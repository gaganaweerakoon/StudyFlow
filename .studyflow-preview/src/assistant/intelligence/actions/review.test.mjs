import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

function workspace() {
  return {
    subjects: ['chem', 'physics'].map(id => ({ id, name: id, chapters: [{ id: 'chapter-' + id,
      topics: [{ id: 'topic-' + id, title: 'Rates' }] }] })),
    sessions: [{ id: 'finished', status: 'completed', title: 'Rates', subjectId: 'chem', dayIndex: 6, date: '2026-12-20', startHour: 8, durationHours: 1 }], focusHistory: [{ id: 'past', completedAt: '2026-12-20T00:00:00Z', durationMinutes: 25, subjectId: 'chem', taskTitle: 'Rates', mode: 'Countdown', qualityRating: 0 }],
    tasks: [{ id: 'other', subjectId: 'physics', title: 'Rates', dueDate: '2026-12-23' }],
    decks: [{ id: 'deck', title: 'Rate cards', subjectId: 'chem', syllabusLinks: { topicIds: ['topic-chem'] } }],
    goals: [], notes: [], quizzes: [], flashcards: [], preferences: {}, pipWriteReceipts: {},
  };
}

test('real review form cancels, rejects expired previews and persists all four actions', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
  const ui = await build({
    stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { AppProvider, useApp } from '../../../context/AppContext';
      import { snapshotWriter } from '../../../desktop/storage';
      import ActionReview from './ActionReview';
      const root = createRoot(document.getElementById('root'));
      function Caller() {
        window.app = useApp();
        return <ActionReview profile="synthetic" notes />;
      }
      window.mount = (initial, revision) => {
        window.app = null;
        let disk = { revision, data: initial };
        const writer = snapshotWriter('workspace', revision, {
          load: async () => structuredClone(disk),
          save: async (_, expected, data) => {
            if (expected !== disk.revision) throw Error('Revision mismatch');
            disk = { revision: expected + 1, data: structuredClone(data) };
            return disk.revision;
          },
        });
        window.writer = writer;
        root.render(<AppProvider key={revision} workspace={{ initial, writer, offlineAchievements: true }}>
          <Caller />
        </AppProvider>);
      };
    ` },
    bundle: true, write: false, outfile: 'fixture.js', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://localhost/');
    for (const file of ui.outputFiles) {
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    }
    await page.addScriptTag({ content: ui.outputFiles.find(file => file.path.endsWith('.js')).text });
    async function mount(snapshot) {
      await page.evaluate(({ data, revision }) => window.mount(data, revision), snapshot);
      await page.waitForFunction(() => !!window.app?.previewPipAction);
    }
    await mount({ data: workspace(), revision: 7 });
    const button = name => page.getByRole('button', { name, exact: true });
    const field = name => ['Study subject', 'Syllabus topic', 'Create', 'Linked deck'].includes(name)
      ? page.getByRole('combobox', { name, exact: true }) : page.getByLabel(name, { exact: true });
    const inspect = () => page.evaluate(() => window.writer.inspect());
    await page.evaluate(() => window.app.saveWorkspace());
    await field('Study subject').selectOption('chem');
    await field('Syllabus topic').selectOption('topic-chem');
    await button('Show subject feedback').click();
    await page.getByText(/0 independent · 0 hinted/).waitFor();
    await field('Title').fill('First draft');
    await field('Note text').fill('Do not save');
    const baseline = await inspect();
    await button('Preview creation').click();
    await button('Cancel creation').click();
    await page.getByText('Cancelled. Nothing saved.').waitFor();
    await button('Preview creation').click();
    await page.evaluate(() => { window.realNow = Date.now; Date.now = () => window.realNow() + 121000; });
    await button('Confirm creation').click();
    await page.getByText(/Preview expired/).waitFor();
    await page.evaluate(() => { Date.now = window.realNow; });
    assert.deepEqual(await inspect(), baseline);

    for (const [kind, collection, values] of [
      ['note', 'notes', { Title: 'Rates', 'Note text': 'Check 2A' }],
      ['card', 'flashcards', { Front: 'Factor?', Back: 'Two' }],
      ['practice', 'quizzes', { Title: 'Review', Question: 'Factor?', Answer: '2', Explanation: '2A' }],
      ['schedule', 'tasks', { Title: 'Revision', 'Due date': '2026-12-23' }],
    ]) {
      await field('Create').selectOption(kind);
      if (kind === 'card') await field('Linked deck').selectOption('deck');
      for (const [label, value] of Object.entries(values)) await field(label).fill(value);
      await button('Preview creation').click();
      await page.getByText('Exact record and receipt').click();
      const { add, receipt, key } = JSON.parse(await page.locator('pre').textContent());
      assert.ok(add[collection]);
      assert.equal(add[collection].id, receipt.link.itemId);
      await button('Confirm creation').click();
      await page.getByText('Created ' + kind + ' · Receipt ' + receipt.link.itemId).waitFor();
      const { data } = await inspect();
      assert.deepEqual(data[collection][0], add[collection]);
      assert.deepEqual(data.pipWriteReceipts[key], receipt);
    }
  } finally {
    await browser.close();
  }
});
