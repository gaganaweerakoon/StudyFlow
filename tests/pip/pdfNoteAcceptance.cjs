const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const fixtureBase = process.env.PIP_FIXTURE_URL || 'http://127.0.0.1:4173/tests/pip/pdf-note-fixture.html';
const chatEndpoint = '**/api/study-assistant/chat';
const statusEndpoint = '**/api/study-assistant/status';

const PRIVACY_CANARIES = [
  'CALENDAR_CANARY_SESSION_91',
  'CALENDAR_CANARY_TURN_91',
  'OTHER_CHAT_CANARY_77',
  'CALENDAR_PREF_CANARY_42_LESSONS',
  'CALENDAR_PREF_CANARY_42_HOMEWORK',
];

const NOTICES = {
  desktopRequired: 'Durable PDF-to-Notes saving requires the desktop StudyFlow SQLite workspace. No changes were saved.',
  reattachExact: 'Reattach the exact original PDF file(s) in the same order to continue this note request.',
  retrySaving: 'Note could not be saved yet. Click Retry saving to keep it in Notes.',
  ordinaryPending: 'Other workspace changes could not be saved yet.',
  conflict: 'This workspace changed in another window.',
  destinationInvalid: 'The selected subject, unit, or chapter is no longer available. Choose an active destination and attach your PDF again.',
  canceled: 'That pending note was canceled. Start a new PDF note request if you still want to save one.',
};

// Minimal valid single-page PDF byte generators with distinct byte hashes.
function makeMinimalPdfBuffer(tag) {
  const safe = String(tag).replace(/[()\\]/g, '');
  const stream = `BT /F1 12 Tf 40 700 Td (${safe}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = Buffer.byteLength(body);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

function createFilePayload(name, tag) {
  return {
    name,
    mimeType: 'application/pdf',
    buffer: makeMinimalPdfBuffer(tag),
  };
}

// Mirror exact Rust serde_json::Value canonicalization (BTreeMap alphabetical object keys).
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

class HostSqliteHarness {
  constructor() {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-a04-pw-'));
    this.dbPath = path.join(this.dir, 'studyflow-data.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS studyflow_storage (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `);
    this.faults = {
      failWorkspaceSaves: 0,
      failNextHistorySave: false,
      failNextWorkspaceSavePreCommit: false,
      loseNextWorkspaceAck: false,
      pauseNextWorkspaceSave: null, // { enteredResolve, gatePromise }
    };
    this.saveCounts = { workspace: 0, assistant_history: 0, assistant_usage: 0 };
  }

  close() {
    this.db.close();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  load(document) {
    const row = this.db
      .prepare('SELECT value, revision FROM studyflow_storage WHERE key = ?')
      .get(document);
    if (!row) return null;
    return { revision: Number(row.revision), data: JSON.parse(String(row.value)) };
  }

  async save(document, expectedRevision, data) {
    if (document === 'assistant_history' && this.faults.failNextHistorySave &&
        (data.pdfNoteJournals?.length ?? 0) > (this.load(document)?.data.pdfNoteJournals?.length ?? 0)) {
      this.faults.failNextHistorySave = false;
      throw new Error('Injected pre-journal assistant_history write failure');
    }

    if (document === 'workspace') {
      if (this.faults.pauseNextWorkspaceSave) {
        const pause = this.faults.pauseNextWorkspaceSave;
        this.faults.pauseNextWorkspaceSave = null;
        pause.enteredResolve();
        await pause.gatePromise;
      }
      if (this.faults.failWorkspaceSaves > 0) {
        this.faults.failWorkspaceSaves -= 1;
        throw new Error('Injected ordinary workspace SQLite failure');
      }
      if (this.faults.failNextWorkspaceSavePreCommit) {
        this.faults.failNextWorkspaceSavePreCommit = false;
        throw new Error('Injected pre-commit workspace write failure');
      }
    }

    const serialized = JSON.stringify(canonicalize(data));
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    let nextRevision;
    try {
      const existing = this.db
        .prepare('SELECT revision FROM studyflow_storage WHERE key = ?')
        .get(document);
      if (!existing) {
        if (expectedRevision !== 0) {
          throw new Error(`Storage revision conflict for ${document}`);
        }
        nextRevision = 1;
        this.db
          .prepare('INSERT INTO studyflow_storage (key, value, revision, updated_at) VALUES (?, ?, ?, ?)')
          .run(document, serialized, nextRevision, now);
      } else {
        const current = Number(existing.revision);
        if (current !== expectedRevision) {
          throw new Error(`Storage revision conflict for ${document}: expected ${expectedRevision}, actual ${current}`);
        }
        nextRevision = current + 1;
        this.db
          .prepare('UPDATE studyflow_storage SET value = ?, revision = ?, updated_at = ? WHERE key = ? AND revision = ?')
          .run(serialized, nextRevision, now, document, expectedRevision);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    this.saveCounts[document] = (this.saveCounts[document] || 0) + 1;

    if (document === 'workspace' && this.faults.loseNextWorkspaceAck) {
      this.faults.loseNextWorkspaceAck = false;
      throw new Error('Injected post-commit IPC ACK loss (row committed in SQLite)');
    }
    return nextRevision;
  }

  injectForeignWorkspaceWrite(foreignTaskTitle) {
    const current = this.load('workspace');
    assert.ok(current, 'Workspace must exist before injecting foreign write');
    const nextData = {
      ...current.data,
      tasks: [
        ...(current.data.tasks || []),
        {
          id: 'task-foreign-window',
          title: foreignTaskTitle,
          dueDate: '2026-12-02',
          dueLabel: 'Later',
          status: 'todo',
          priority: 'low',
          estimatedMinutes: 15,
          description: 'Foreign window mutation',
          subtasks: [],
          subjectId: 'sub-chem-si',
        },
      ],
    };
    const serialized = JSON.stringify(canonicalize(nextData));
    const nextRevision = current.revision + 1;
    this.db
      .prepare('UPDATE studyflow_storage SET value = ?, revision = ?, updated_at = ? WHERE key = ?')
      .run(serialized, nextRevision, Date.now(), 'workspace');
    return nextRevision;
  }
}

function eventResponse(events) {
  return {
    contentType: 'application/x-ndjson',
    body: events.map((e) => JSON.stringify(e)).join('\n') + '\n',
  };
}

function assertNoPrivacyCanaries(req, label) {
  const raw = JSON.stringify(req);
  for (const canary of PRIVACY_CANARIES) {
    assert.ok(!raw.includes(canary), `${label}: leaked privacy canary "${canary}"`);
  }
}

async function attachHostSqlite(page, harness) {
  await page.exposeFunction('__A04_SQLITE_BRIDGE_LOAD__', (doc) => harness.load(doc));
  await page.exposeFunction('__A04_SQLITE_BRIDGE_SAVE__', (doc, rev, data) => harness.save(doc, rev, data));
}

async function setupMockProvider(page) {
  const fixtureOrigin = new URL(fixtureBase).origin;
  await page.route('**/*', (route) => new URL(route.request().url()).origin === fixtureOrigin
    ? route.fallback() : route.abort('blockedbyclient'));
  const intentRequests = [];
  const noteRequests = [];
  const titleRequests = [];
  const otherChatRequests = [];

  await page.route(statusEndpoint, (route) =>
    route.fulfill({ json: { geminiConfigured: true } }),
  );
  await page.route(chatEndpoint, async (route) => {
    const req = route.request().postDataJSON();
    const prompt = String(req.prompt || '').trim();

    if (
      prompt.startsWith('Write a crisp 3 to 6 word title') ||
      prompt.startsWith('Generate 2 or 3 concise')
    ) {
      if (prompt.startsWith('Write a crisp 3 to 6 word title')) titleRequests.push(req);
      return route.fulfill(
        eventResponse([
          { type: 'text', text: prompt.startsWith('Generate 2 or 3') ? '[]' : 'SHOULD_NOT_CALL_AI_TITLE' },
          { type: 'done' },
        ]),
      );
    }

    if (req.studyGeneration === 'turn_intent') {
      intentRequests.push(req);
      assertNoPrivacyCanaries(req, 'turn_intent');
      const lower = prompt.toLowerCase();
      const destination = /^1\.2\s/.test(prompt.trim());
      const explicitWrite = !destination && /note|සටහන|ノート/i.test(lower);
      return route.fulfill(
        eventResponse([
          {
            type: 'text',
            text: JSON.stringify({
              routingText: prompt,
              explicitWrite,
              ...(explicitWrite ? { tool: 'create_note' } : {}),
              ...(destination ? { noteClarification: 'destination' } : {}),
              detailed: false,
              reminder: 'none',
            }),
          },
          { type: 'done' },
        ]),
      );
    }

    const readOnlyPdf = Boolean(req.documents?.length) &&
      req.workspaceActions === false && Array.isArray(req.allowedTools) && req.allowedTools.length === 0;
    const isA04NoteGen = Boolean(req.documents?.length) &&
      (readOnlyPdf || req.allowedTools?.includes('create_note'));

    if (isA04NoteGen) {
      noteRequests.push(req);
      assertNoPrivacyCanaries(req, 'pdf_note_generation');
      const count = noteRequests.length;
      if (readOnlyPdf) {
        return route.fulfill(
          eventResponse([
            {
              type: 'text',
              text: `Read-only regenerated study guide #${count} preserving verified note receipt.`,
            },
            { type: 'done' },
          ]),
        );
      }
      return route.fulfill(
        eventResponse([
          {
            type: 'action',
            action: 'create_note',
            arguments: {
              title: `Generated PDF Study Note #${count}`,
              content: 'Key equations and concepts extracted from the attached PDF.',
            },
          },
          { type: 'done' },
        ]),
      );
    }

    otherChatRequests.push(req);
    return route.fulfill(
      eventResponse([{ type: 'text', text: `Generic tutor reply #${otherChatRequests.length}` }, { type: 'done' }]),
    );
  });

  return { intentRequests, noteRequests, titleRequests, otherChatRequests };
}

async function attachFiles(page, files, paneSelector = '[data-testid="full-pip-pane"]') {
  const input = page.locator(`${paneSelector} input[type="file"]`).first();
  const pane = page.locator(paneSelector);
  const previous = pane.locator('button[title="Remove attachment"]');
  while (await previous.count()) await previous.first().click();
  await input.setInputFiles(files);
  await pane.getByText('Reading PDF', { exact: false }).waitFor({ state: 'hidden' });
  for (const file of files) {
    await pane.getByRole('button', { name: `Remove ${file.name}`, exact: true }).waitFor({ state: 'attached' });
  }
}

async function sendMessage(page, text, paneSelector = '[data-testid="full-pip-pane"]') {
  const pane = page.locator(paneSelector);
  const textbox = pane.getByRole('textbox', { name: 'Message Pip' });
  await textbox.fill(text);
  await pane.getByRole('button', { name: 'Send message' }).click();
}

async function readWorkspaceState(page) {
  return JSON.parse(await page.getByTestId('workspace-state').textContent());
}

async function readAssistantState(page) {
  return JSON.parse(await page.getByTestId('assistant-state').textContent());
}

// 1. Browser / non-exact surface must fail closed with 0 writes and 0 tutor fallback.
async function verifyBrowserFailClosed(browser) {
  const page = await browser.newPage({ viewport: { width: 1120, height: 860 } });
  page.setDefaultTimeout(12_000);
  try {
    const mock = await setupMockProvider(page);
    await page.goto(`${fixtureBase}?mode=browser&session=browser-fail-closed`);
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    const wsBefore = await readWorkspaceState(page);
    assert.equal(wsBefore.exactDurablePipNoteReady, false, 'Browser mode must not report exactDurablePipNoteReady');

    await attachFiles(page, [createFilePayload('chem.pdf', 'SINHALA_PDF_BYTES_A')]);
    await sendMessage(page, 'මේ PDF එකෙන් රසායන විද්‍යාව 1.2 රසායනික ගණනය සඳහා සටහනක් සාදන්න');
    await page.getByText(NOTICES.desktopRequired, { exact: false }).filter({ visible: true }).waitFor({ state: 'attached' });

    const wsAfter = await readWorkspaceState(page);
    assert.equal(wsAfter.notes.length, 0, 'Browser fail-closed must create 0 notes');
    assert.equal(mock.noteRequests.length, 0, 'Browser fail-closed must make 0 note generation calls');
    assert.equal(mock.otherChatRequests.length, 0, 'Browser fail-closed must not fall through to generic tutor');
  } catch (error) {
    if (process.env.PIP_A04_DEBUG) console.error((await page.locator('body').innerText()).slice(-2200));
    throw error;
  } finally {
    await page.close();
  }
}

// 2. Two-script (Sinhala + Japanese) clarification, reload, ordered SHA-256 verification, privacy canaries, and read-only Regenerate.
async function verifyTwoScriptClarificationPrivacyAndRegenerate(browser) {
  const harness = new HostSqliteHarness();
  const page = await browser.newPage({ viewport: { width: 1120, height: 860 } });
  page.setDefaultTimeout(15_000);
  try {
    await attachHostSqlite(page, harness);
    const mock = await setupMockProvider(page);
    await page.goto(`${fixtureBase}?mode=desktop&session=two-script`);
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    const pdfA = createFilePayload('lecture-a.pdf', 'CHEM_BYTES_A_EXACT');
    const pdfB = createFilePayload('lecture-b.pdf', 'CHEM_BYTES_B_EXACT');
    const pdfAWrongBytes = createFilePayload('lecture-a.pdf', 'CHEM_BYTES_A_TAMPERED');

    // Step A: Sinhala subject-only request -> chapter clarification (0 notes created).
    await attachFiles(page, [pdfA, pdfB]);
    const originalPrompt = 'මේ PDF දෙකෙන් රසායන විද්‍යාව සඳහා විභාග සටහනක් සාදන්න (chapter)';
    await sendMessage(page, originalPrompt);
    await page.getByText('Which chapter in රසායන විද්‍යාව should hold this note?', { exact: true }).waitFor({ state: 'attached' });
    const originalChatId = (await readAssistantState(page)).activeId;

    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Clarification turn must not create a note');
    const persistedHistAfterClarify = harness.load('assistant_history');
    assert.ok(
      !JSON.stringify(persistedHistAfterClarify).includes('%PDF-1.4') &&
      !JSON.stringify(persistedHistAfterClarify).includes('CHEM_BYTES_A_EXACT'),
      'Persisted SQLite history must never contain raw PDF bytes or extracted source text',
    );

    // Step B: Reload page, verify unresolved clarification without files does NOT fall through to tutor.
    await page.reload();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    await page.evaluate((id) => window.__A04_TEST_API__.selectChat(id), originalChatId);
    await page.getByText('Which chapter in රසායන විද්‍යාව should hold this note?', { exact: true }).waitFor({ state: 'attached' });
    const preInvalidCalls = [mock.intentRequests.length, mock.noteRequests.length, mock.otherChatRequests.length];
    await sendMessage(page, '1.2 රසායනික ගණනය');
    await page.getByText(NOTICES.reattachExact, { exact: false }).filter({ visible: true }).waitFor({ state: 'attached' });
    assert.equal(mock.otherChatRequests.length, 0, 'Missing files after reload must not fall through to tutor');

    // Step C: Same filename but WRONG bytes -> rejected.
    await attachFiles(page, [pdfAWrongBytes, pdfB]);
    await sendMessage(page, '1.2 රසායනික ගණනය');
    await page.getByText(NOTICES.reattachExact, { exact: false }).filter({ visible: true }).waitFor({ state: 'attached' });
    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Tampered bytes must not create a note');

    // Step D: Reordered [B, A] -> rejected.
    await attachFiles(page, [pdfB, pdfA]);
    await sendMessage(page, '1.2 රසායනික ගණනය');
    await page.getByText(NOTICES.reattachExact, { exact: false }).filter({ visible: true }).waitFor({ state: 'attached' });
    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Reordered files [B, A] must be rejected');

    assert.deepEqual([mock.intentRequests.length, mock.noteRequests.length, mock.otherChatRequests.length],
      preInvalidCalls, 'Missing, wrong and reordered attachments must trigger zero calls');

    // Step E: Exact ordered [A, B] -> succeeds with 1 durable note + receipt, 0 privacy canaries, 0 AI title calls.
    await attachFiles(page, [pdfA, pdfB]);
    await sendMessage(page, '1.2 රසායනික ගණනය');
    await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent).notes.length === 1);

    const wsAfterCommit = await readWorkspaceState(page);
    assert.equal(wsAfterCommit.notes.length, 1, 'Exact ordered files must commit exactly 1 note');
    assert.equal(wsAfterCommit.notes[0].subjectId, 'sub-chem-si');
    assert.deepEqual(wsAfterCommit.notes[0].syllabusLinks?.chapterIds, ['ch-chem-2']);
    assert.equal(Object.keys(wsAfterCommit.pipWriteReceipts).length, 1, 'Workspace must store atomic note write receipt');
    assert.equal(wsAfterCommit.sessions.length, 1, 'Calendar sessions must remain untouched');
    assert.equal(mock.titleRequests.length, 0, 'A04 path must make 0 AI title calls');
    assert.equal(mock.otherChatRequests.length, 0, 'A04 path must make 0 generic tutor calls');

    const lastNoteReq = mock.noteRequests.at(-1);
    assert.deepEqual(lastNoteReq.history, [], 'A04 note generator call must send history: []');
    assert.ok(lastNoteReq.prompt.includes(originalPrompt), 'Clarification replay must preserve original note instruction');

    // Step F: Reload and test read-only Regenerate (must require exact ordered bytes, preserve verified receipt, 0 extra notes).
    await page.reload();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    // Re-attach exact ordered bytes and click Regenerate.
    await page.evaluate((id) => window.__A04_TEST_API__.selectChat(id), originalChatId);
    await page.getByRole('button', { name: 'Open note', exact: true }).waitFor();
    await attachFiles(page, [pdfA, pdfB]);
    const intentsBeforeRegen = mock.intentRequests.length;
    await page.getByRole('button', { name: 'Regenerate reply' }).last().click();
    await page.getByTestId('full-pip-pane').getByText('Read-only regenerated study guide', { exact: false }).waitFor({ state: 'visible' });

    assert.equal(mock.intentRequests.length, intentsBeforeRegen, 'Read-only Regenerate must make 0 turn_intent calls');
    assert.equal(mock.titleRequests.length, 0, 'Read-only Regenerate must make 0 AI title calls');
    const regenReq = mock.noteRequests.at(-1);
    assert.equal(regenReq.workspaceActions, false, 'Regenerate must disable workspace actions');
    assert.deepEqual(regenReq.allowedTools, [], 'Regenerate must set allowedTools: []');
    assert.deepEqual(regenReq.history, [], 'Regenerate must set history: []');
    assert.ok(regenReq.prompt.includes(originalPrompt), 'Regenerate must restore exact originalPrompt');

    const wsAfterRegen = await readWorkspaceState(page);
    assert.equal(wsAfterRegen.notes.length, 1, 'Read-only Regenerate must not create a second note');
    const assistantAfterRegen = await readAssistantState(page);
    const regenMsg = assistantAfterRegen.messages.at(-1);
    assert.ok(regenMsg.appliedActions?.length >= 1, 'Read-only Regenerate must preserve verified appliedActions');
    assert.ok(regenMsg.actionLinks?.length >= 1, 'Read-only Regenerate must preserve verified actionLinks');

    // Step G: Second script (Japanese) direct full destination test.
    const jpPdf = createFilePayload('mechanics.pdf', 'JAPANESE_PHYS_PDF_BYTES');
    await attachFiles(page, [jpPdf]);
    await sendMessage(page, 'このPDFから 物理学 の 1.2 力学の基礎 のノートを作成してください');
    await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent).notes.length === 2);

    const wsAfterJp = await readWorkspaceState(page);
    assert.equal(wsAfterJp.notes.length, 2, 'Japanese destination PDF note must commit durably');
    const japanese = wsAfterJp.notes.find((note) => note.subjectId === 'sub-phys-ja');
    assert.deepEqual(japanese?.syllabusLinks?.chapterIds, ['ch-phys-2']);
    assert.equal(mock.titleRequests.length, 0, 'Japanese A04 path must still make 0 AI title calls');
  } catch (error) {
    if (process.env.PIP_A04_DEBUG) console.error((await page.locator('body').innerText()).slice(-3000));
    throw error;
  } finally {
    await page.close();
    harness.close();
  }
}

// 3. Interruption/reopen at pre-journal, pre-commit, post-commit lost ACK, plus cross-surface dual-composer race & non-resurrection.
async function verifyInterruptionReopenCrossSurfaceAndNonResurrection(browser, reloadAfterLostAck = true) {
  const harness = new HostSqliteHarness();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.setDefaultTimeout(15_000);
  try {
    await attachHostSqlite(page, harness);
    const mock = await setupMockProvider(page);
    await page.goto(`${fixtureBase}?mode=desktop&surface=dual&session=interruption-race`);
    await page.locator('[data-testid="full-pip-pane"]').getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    const pdf1 = createFilePayload('stoich.pdf', 'STOICH_EXACT_BYTES_1');

    // 3A. Pre-journal history write failure -> 0 workspace mutation, 0 Retry saving ghost.
    harness.faults.failNextHistorySave = true;
    await attachFiles(page, [pdf1], '[data-testid="full-pip-pane"]');
    await sendMessage(page, 'රසායන විද්‍යාව 1.2 රසායනික ගණනය සටහනක් සාදන්න', '[data-testid="full-pip-pane"]');
    await page.getByText('StudyFlow could not record recovery metadata before saving.', { exact: false }).first().waitFor({ state: 'attached' });
    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Pre-journal failure must create 0 notes');

    // 3B. Post-journal / pre-commit workspace failure -> journal persisted, 0 notes, reopen has 0 auto-writes, dual-surface Retry saving commits exactly 1 note with 0 model calls.
    harness.faults.failNextWorkspaceSavePreCommit = true;
    await attachFiles(page, [pdf1], '[data-testid="full-pip-pane"]');
    await sendMessage(page, 'රසායන විද්‍යාව 1.2 රසායනික ගණනය සටහනක් සාදන්න', '[data-testid="full-pip-pane"]');
    await page.getByText(NOTICES.retrySaving, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'attached' });
    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Pre-commit failure must never display uncommitted note');

    const savesBeforeReload = harness.saveCounts.workspace;
    const interruptedChatId = (await readAssistantState(page)).activeId;
    const noteCallsBeforeReload = mock.noteRequests.length;
    await page.reload();
    await page.locator('[data-testid="full-pip-pane"]').getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });
    await page.evaluate((id) => window.__A04_TEST_API__.selectChat(id), interruptedChatId);
    await page.locator('[data-testid="full-pip-pane"]').getByRole('button', { name: 'Retry saving', exact: true }).first().waitFor();
    await page.locator('[data-testid="floating-pip-pane"]').getByRole('button', { name: 'Retry saving', exact: true }).first().waitFor();
    assert.equal(harness.saveCounts.workspace, savesBeforeReload, 'Reopen must perform 0 automatic workspace writes');

    // Trigger same-tick Full Pip + Floating Pip Retry saving click race.
    await page.evaluate(() => window.__A04_TEST_API__.triggerDualSurfaceRetry());
    await page.waitForFunction(() => {
      const ws = JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent);
      return ws.notes.length === 1;
    });
    assert.equal(mock.noteRequests.length, noteCallsBeforeReload, 'Explicit Retry saving must make 0 model re-calls');
    assert.equal(harness.saveCounts.workspace, savesBeforeReload + 1, 'Concurrent retry must produce exactly one workspace write');
    assert.equal((await readWorkspaceState(page)).notes.length, 1, 'Cross-surface same-tick Retry race must commit exactly 1 note');

    // 3C. Delete committed note -> reload -> verify non-resurrection (0 resurrected notes).
    await page.getByRole('button', { name: 'Delete first note', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent).notes.length === 0);
    await page.evaluate(() => window.__A04_TEST_API__.flushWorkspaceWriter());
    await page.reload();
    await page.locator('[data-testid="full-pip-pane"]').getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });
    assert.equal((await readWorkspaceState(page)).notes.length, 0, 'Deleted committed note must never resurrect after reload');

    // 3D. Post-commit lost ACK -> row IS in SQLite, app shows Retry saving, reload does 0 auto-writes, explicit Retry reconciles with 1 note, 0 duplicates, 0 model calls.
    harness.faults.loseNextWorkspaceAck = true;
    const pdf2 = createFilePayload('thermo.pdf', 'THERMO_EXACT_BYTES_2');
    await attachFiles(page, [pdf2], '[data-testid="full-pip-pane"]');
    await sendMessage(page, '物理学 1.2 力学の基礎 ノート作成', '[data-testid="full-pip-pane"]');
    await page.getByText(NOTICES.retrySaving, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'attached' });

    const sqliteAfterLostAck = harness.load('workspace');
    assert.equal(sqliteAfterLostAck.data.notes.length, 1, 'Lost-ACK commit must already exist durably in SQLite');

    const noteCallsBeforeReconcile = mock.noteRequests.length;
    const writesBeforeReconcile = harness.saveCounts.workspace;
    const lostAckChatId = (await readAssistantState(page)).activeId;
    const persistedNoteId = sqliteAfterLostAck.data.notes[0].id;
    if (reloadAfterLostAck) {
      await page.reload();
      await page.locator('[data-testid="full-pip-pane"]').getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });
      await page.evaluate((id) => window.__A04_TEST_API__.selectChat(id), lostAckChatId);
    }
    await page.locator('[data-testid="full-pip-pane"]').getByRole('button', { name: 'Retry saving' }).first().click();
    await page.waitForFunction(() => {
      const ast = JSON.parse(document.querySelector('[data-testid="assistant-state"]').textContent);
      return !ast.messages.some((m) => m.savePending);
    });
    assert.equal(mock.noteRequests.length, noteCallsBeforeReconcile, 'Lost-ACK reconciliation must make 0 model calls');
    assert.equal((await readWorkspaceState(page)).notes.length, 1, 'Lost-ACK reconciliation must yield exactly 1 note with 0 duplicates');
    assert.equal(harness.saveCounts.workspace, writesBeforeReconcile, 'Retry must not perform a second workspace write after a lost ACK');
    await page.getByRole('button', { name: 'Add same-title decoy' }).click();
    await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent).notes.length === 2);
    await page.locator('[data-testid="full-pip-pane"]').getByRole('button', { name: 'Open note', exact: true }).last().click();
    assert.equal((await readWorkspaceState(page)).selectedNoteId, persistedNoteId, 'Open note must target the recovered note ID, not the same-title decoy');
    await page.getByRole('button', { name: 'Select same-title decoy' }).click();
    assert.notEqual((await readWorkspaceState(page)).selectedNoteId, persistedNoteId, 'Fixture must select the decoy before the floating click');
    await page.locator('[data-testid="floating-pip-pane"]').getByRole('button', { name: 'Open note', exact: true }).last().click();
    assert.equal((await readWorkspaceState(page)).selectedNoteId, persistedNoteId, 'Floating Pip must target the same recovered note ID');
  } catch (error) {
    if (process.env.PIP_A04_DEBUG) console.error((await page.locator('body').innerText()).slice(-3500));
    throw error;
  } finally {
    await page.close();
    harness.close();
  }
}

// 4. UI-level Proof: Failed ordinary save -> A04 attempt fails closed preserving ordinary pending & saveError -> ordinary persistence recovers -> both ordinary edit and A04 note+receipt survive reload without stale autosave clobber.
async function verifyFailedOrdinarySaveLaneSeparationAndRecovery(browser) {
  const harness = new HostSqliteHarness();
  const page = await browser.newPage({ viewport: { width: 1120, height: 860 } });
  page.setDefaultTimeout(15_000);
  try {
    await attachHostSqlite(page, harness);
    const mock = await setupMockProvider(page);
    await page.goto(`${fixtureBase}?mode=desktop&session=ordinary-lane-proof`);
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    // Step 1: Fail ordinary workspace save twice (initial ordinary edit + A04's flush-before-saveExact attempt).
    harness.faults.failWorkspaceSaves = 2;
    await page.getByRole('button', { name: 'Make ordinary dirty edit', exact: true }).click();
    await page.getByText('StudyFlow could not save workspace changes.', { exact: false }).waitFor({ state: 'visible' });
    assert.equal(
      await page.evaluate(() => window.__A04_TEST_API__.hasOrdinaryPending()),
      true,
      'Failed ordinary edit must remain in ordinary writer pending slot',
    );

    // Step 2: Attempt A04 PDF-to-Notes save while ordinary dirty edit is blocked/failed.
    const pdf = createFilePayload('lane-proof.pdf', 'LANE_SEPARATION_PDF_BYTES');
    await attachFiles(page, [pdf]);
    await sendMessage(page, 'රසායන විද්‍යාව 1.2 රසායනික ගණනය සටහනක් සාදන්න');
    await page.getByRole('button', { name: 'Retry saving', exact: true }).first().waitFor();

    // Ordinary pending slot and error banner MUST still be intact; A04 failed closed without clobbering ordinary work.
    await page.getByText('StudyFlow could not save workspace changes.', { exact: false }).waitFor({ state: 'visible' });
    assert.equal(
      await page.evaluate(() => window.__A04_TEST_API__.hasOrdinaryPending()),
      true,
      'A04 save attempt must NEVER clear or replace failed ordinary pending slot',
    );
    const wsBlocked = await readWorkspaceState(page);
    assert.equal(wsBlocked.notes.length, 0, 'Blocked A04 note must not mutate React state');
    assert.equal(wsBlocked.tasks[0].title, 'Dirty ordinary edit 1', 'Ordinary edit must remain intact in React state');

    // Step 3: Ordinary persistence recovers -> click Retry saving -> ordinary flushes first, then A04 commits durably.
    const noteCallsBeforeRetry = mock.noteRequests.length;
    await page.getByRole('button', { name: 'Retry saving' }).first().click();
    await page.waitForFunction(() => {
      const ws = JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent);
      return ws.notes.length === 1 && Object.keys(ws.pipWriteReceipts).length === 1;
    });
    assert.equal(mock.noteRequests.length, noteCallsBeforeRetry, 'Retry saving after ordinary recovery must make 0 model calls');

    // Step 4: Pause a second A04 commit mid-flight and trigger a concurrent ordinary React edit; verify merged state survives flush + reload.
    let releasePause;
    let enteredResolve;
    const enteredPromise = new Promise((r) => { enteredResolve = r; });
    const gatePromise = new Promise((r) => { releasePause = r; });
    harness.faults.pauseNextWorkspaceSave = { enteredResolve, gatePromise };

    const pdfConcurrent = createFilePayload('concurrent.pdf', 'CONCURRENT_EDIT_PDF_BYTES');
    await attachFiles(page, [pdfConcurrent]);
    await sendMessage(page, '物理学 1.2 力学の基礎 ノート作成');
    await enteredPromise;

    // Mutate ordinary task while saveExact is in-flight!
    await page.evaluate(() => window.__A04_TEST_API__.triggerConcurrentOrdinaryEdit('Concurrent edit during saveExact'));
    releasePause();

    await page.waitForFunction(() => {
      const ws = JSON.parse(document.querySelector('[data-testid="workspace-state"]').textContent);
      return ws.notes.length === 2;
    });
    await page.evaluate(() => window.__A04_TEST_API__.flushWorkspaceWriter());

    // Step 5: Reload from SQLite and verify ALL work survived (ordinary edit, concurrent edit, both A04 notes + receipts).
    await page.reload();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });
    const wsReloaded = await readWorkspaceState(page);
    assert.equal(wsReloaded.tasks[0].title, 'Concurrent edit during saveExact', 'Concurrent ordinary edit must survive without stale autosave clobber');
    assert.equal(wsReloaded.notes.length, 2, 'Both durable A04 notes must survive reload');
    assert.equal(Object.keys(wsReloaded.pipWriteReceipts).length, 2, 'Both atomic note receipts must survive reload');

    // Step 6: Foreign window CAS conflict must fail closed with 0 revision adoption and 0 clobbering.
    const revBeforeForeign = await page.evaluate(() => window.__A04_TEST_API__.getWorkspaceRevision());
    harness.injectForeignWorkspaceWrite('FOREIGN_WINDOW_TASK_99');
    const pdfForeign = createFilePayload('foreign-cas.pdf', 'FOREIGN_CAS_PDF_BYTES');
    await attachFiles(page, [pdfForeign]);
    await sendMessage(page, 'රසායන විද්‍යාව 1.2 රසායනික ගණනය සටහනක් සාදන්න');
    await page.getByRole('button', { name: 'Retry saving', exact: true }).first().waitFor();
    const revAfterForeign = await page.evaluate(() => window.__A04_TEST_API__.getWorkspaceRevision());
    assert.equal(revAfterForeign, revBeforeForeign, 'Foreign snapshot CAS conflict must NOT adopt foreign revision');
    const sqliteForeign = harness.load('workspace');
    assert.ok(
      sqliteForeign.data.tasks.some((t) => t.title === 'FOREIGN_WINDOW_TASK_99'),
      'Foreign window write in SQLite must never be clobbered',
    );
  } catch (error) {
    if (process.env.PIP_A04_DEBUG) console.error((await page.locator('body').innerText()).slice(-3500));
    throw error;
  } finally {
    await page.close();
    harness.close();
  }
}

// Changing scope while an ordinary save is blocking the A04 lane must stop before CAS.
async function verifyRevokedContextDuringFlush(browser) {
  const harness = new HostSqliteHarness();
  const page = await browser.newPage({ viewport: { width: 1120, height: 860 } });
  page.setDefaultTimeout(12_000);
  let release;
  try {
    await attachHostSqlite(page, harness);
    await setupMockProvider(page);
    await page.goto(`${fixtureBase}?mode=desktop&session=pre-cas-revocation`);
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor();

    // First ordinary edit fails and remains pending. A04 must flush it before CAS.
    harness.faults.failWorkspaceSaves = 1;
    await page.getByRole('button', { name: 'Make ordinary dirty edit', exact: true }).click();
    await page.waitForFunction(() => window.__A04_TEST_API__?.hasOrdinaryPending());
    let enteredResolve;
    const entered = new Promise((resolve) => { enteredResolve = resolve; });
    const gatePromise = new Promise((resolve) => { release = resolve; });
    harness.faults.pauseNextWorkspaceSave = { enteredResolve, gatePromise };
    await attachFiles(page, [createFilePayload('scope.pdf', 'CONTEXT_REVOKED_DURING_FLUSH')]);
    await sendMessage(page, 'රසායන විද්‍යාව 1.2 රසායනික ගණනය සටහනක් සාදන්න');
    let timer;
    try {
      await Promise.race([entered, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('A04 did not enter the awaited ordinary flush')), 10_000);
      })]);
    } finally {
      clearTimeout(timer);
    }
    await page.getByRole('button', { name: 'Toggle workspace context', exact: true }).click();
    await page.waitForFunction(() => !JSON.parse(document.querySelector('[data-testid="assistant-state"]').textContent).includeContext);
    release();
    await page.waitForFunction(() => !JSON.parse(document.querySelector('[data-testid="assistant-state"]').textContent).busy);
    await page.evaluate(() => window.__A04_TEST_API__.flushWorkspaceWriter());

    const snapshot = harness.load('workspace').data;
    assert.equal(snapshot.tasks[0].title, 'Dirty ordinary edit 1');
    assert.equal(snapshot.notes.length, 0, 'Revoked consent must prevent note CAS after the ordinary flush');
    assert.equal(Object.keys(snapshot.pipWriteReceipts ?? {}).length, 0, 'Revoked consent must not persist a success receipt');
  } catch (error) {
    if (process.env.PIP_A04_DEBUG) console.error((await page.locator('body').innerText()).slice(-3500));
    throw error;
  } finally {
    release?.();
    await page.close();
    harness.close();
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PIP_CHROMIUM_PATH || undefined });
  try {
    if (process.env.PIP_A04_ONLY) {
      const stages = { browser: verifyBrowserFailClosed, clarify: verifyTwoScriptClarificationPrivacyAndRegenerate, retry: verifyInterruptionReopenCrossSurfaceAndNonResurrection, sameSession: (browser) => verifyInterruptionReopenCrossSurfaceAndNonResurrection(browser, false), lanes: verifyFailedOrdinarySaveLaneSeparationAndRecovery, revocation: verifyRevokedContextDuringFlush };
      assert.ok(stages[process.env.PIP_A04_ONLY]);
      await stages[process.env.PIP_A04_ONLY](browser);
      return;
    }
    await verifyBrowserFailClosed(browser);
    await verifyTwoScriptClarificationPrivacyAndRegenerate(browser);
    await verifyInterruptionReopenCrossSurfaceAndNonResurrection(browser);
    await verifyInterruptionReopenCrossSurfaceAndNonResurrection(browser, false);
    await verifyFailedOrdinarySaveLaneSeparationAndRecovery(browser);
    await verifyRevokedContextDuringFlush(browser);
    console.log('A04 PDF-to-Notes acceptance suite passed.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
