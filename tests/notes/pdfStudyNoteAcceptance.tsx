// Isolated browser acceptance fixture. Never imported by the production entry.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import { preparePdfStudyNotePreview, type PdfStudyPreviewIssue } from '../../src/notes/pdfStudyNotePreviewAdapter';
import { formatPdfStudyNoteMarkdown, type PdfStudyProviderResponse } from '../../src/notes/pdfStudyNoteCoverage';
import {
  createPdfStudyRunController, type PdfStudyRunController, type PdfStudyRunInput, type PdfStudyRunPreview,
  type PdfStudyRunProviderRequest,
} from '../../src/notes/pdfStudyNoteRun';
import {
  resolvePdfStudyNoteDestination, type PdfStudyNoteDestinationResult, type PdfStudyNoteSyllabusSubject,
} from '../../src/notes/pdfStudyNoteDestination';

const chapterLabel = 'හැඳින්වීම';
const originalSubjects: readonly PdfStudyNoteSyllabusSubject[] = [{
  id: 'private-fixture-subject-id', code: 'CH', name: 'රසායන විද්‍යාව',
  units: [
    { id: 'private-fixture-first-unit-id', title: 'රසායනික බන්ධන' },
    { id: 'private-fixture-second-unit-id', title: 'ඔක්සිහරණය' },
  ],
  chapters: [
    { id: 'private-fixture-first-chapter-id', unitId: 'private-fixture-first-unit-id', title: chapterLabel },
    { id: 'private-fixture-second-chapter-id', unitId: 'private-fixture-second-unit-id', title: chapterLabel },
  ],
}];
const scopeSubject = originalSubjects[0];
const providerMode = new URLSearchParams(location.search).get('provider');
const delayButtons = {
  default: 'Release delayed provider',
  old: 'Release old file provider',
  replacement: 'Release replacement file provider',
} as const;
type DelayLane = keyof typeof delayButtons;
type Ready = Extract<PdfStudyNoteDestinationResult, {status: 'ready'}>;

function Fixture() {
  const [prepared, setPrepared] = useState<PdfStudyRunInput>();
  const [issues, setIssues] = useState<readonly PdfStudyPreviewIssue[]>([]);
  const sources = prepared?.sources ?? [];
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<PdfStudyRunPreview>();
  const [subjects, setSubjects] = useState(originalSubjects);
  const [unitId, setUnitId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [destination, setDestination] = useState<Ready>();
  const [destinationMessage, setDestinationMessage] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [trace, setTrace] = useState<readonly PdfStudyRunProviderRequest[]>([]);
  const [aborts, setAborts] = useState(0);
  const [held, setHeld] = useState<readonly DelayLane[]>([]);
  const [released, setReleased] = useState<readonly DelayLane[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const routeSignal = useRef<AbortController | undefined>(undefined);
  const extractionSignal = useRef<AbortController | undefined>(undefined);
  const runner = useRef<PdfStudyRunController | undefined>(undefined);
  const liveInput = useRef<PdfStudyRunInput | undefined>(undefined);
  const fileEpoch = useRef(0);
  const releases = useRef(new Map<DelayLane, () => void>());

  useEffect(() => () => {
    extractionSignal.current?.abort();
    routeSignal.current?.abort();
  }, []);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    const epoch = ++fileEpoch.current;
    liveInput.current = undefined;
    runner.current = undefined;
    routeSignal.current?.abort();
    extractionSignal.current?.abort();
    const extraction = new AbortController();
    extractionSignal.current = extraction;
    setPrepared(undefined);
    setIssues([]);
    setPreview(undefined);
    setDestination(undefined);
    setDestinationMessage('');
    setSaveMessage('');
    setError('');
    setLoading(files.length > 0);
    setAcknowledged(false);
    if (!files.length) return;
    try {
      const outcome = await preparePdfStudyNotePreview({
        scope: {workspaceId: 'private-fixture-workspace-id', runId: crypto.randomUUID(), subjectId: scopeSubject.id},
        outputLanguage: 'si-LK',
        files: files.map(file => ({file})),
        batchLimits: {maxChunks: 1},
      }, {signal: extraction.signal});
      if (fileEpoch.current !== epoch) return;
      if (outcome.status === 'ready') {
        setPrepared(outcome.input);
        setIssues(outcome.issues);
      } else if (outcome.status === 'blocked') {
        setError('Local PDF preparation blocked: ' + outcome.issue.reason);
      }
    } catch {
      if (fileEpoch.current === epoch) setError('Local PDF preparation failed.');
    } finally {
      if (fileEpoch.current === epoch) setLoading(false);
    }
  }

  async function execute(controller: PdfStudyRunController) {
    setAcknowledged(false);
    setSaveMessage('');
    const pending = controller.runPending();
    setPreview(controller.preview());
    const current = await pending;
    if (runner.current === controller) setPreview(current);
  }

  function start() {
    if (!prepared?.sources.length) return;
    routeSignal.current?.abort();
    const abort = new AbortController();
    routeSignal.current = abort;
    const input: PdfStudyRunInput = {
      ...prepared,
      scope: {...prepared.scope, runId: crypto.randomUUID()},
    };
    liveInput.current = input;
    setDestination(undefined);
    setDestinationMessage('');
    const attempts = new Map<string, number>();
    const controller = createPdfStudyRunController(input, {
      readLiveIdentity: () => liveInput.current,
      signal: abort.signal,
      provider: (request, signal) => {
        setTrace(previous => [...previous, request]);
        const call = (attempts.get(request.batchId) ?? 0) + 1;
        attempts.set(request.batchId, call);
        const [{chunkId, text}] = request.chunks;
        const missingTerminal = text.includes('SECOND_FINAL_CANARY') && call === 1;
        const isPractice = text.includes('QUESTION_ONLY_CANARY') || text.includes('COPIED_LIST_CANARY');
        const simulateBadNote = text.includes('COPIED_LIST_CANARY') && call === 1;
        const excluded = isPractice && !simulateBadNote;
        const content = {
          batchId: request.batchId,
          chunks: [excluded ? {chunkId, disposition: 'excluded', reason: 'question_only'} : {chunkId, disposition: 'noted'}],
          sections: excluded ? [] : [{
            kind: 'concept', heading: 'ප්‍රධාන සංකල්පය', chunkIds: [chunkId],
            paragraphs: simulateBadNote ? ['1. What is COPIED_LIST_CANARY?\n2. Why is it copied?'] :
              [text.includes('FIRST_FINAL_CANARY') ? 'අවසන් පිටුව FIRST_FINAL_CANARY' :
                text.includes('SECOND_FINAL_CANARY') ? 'දෙවන ගොනුව SECOND_FINAL_CANARY' :
                  text.includes('FILE_RESELECT_OLD_CANARY') ? 'Abandoned FILE_RESELECT_OLD_CANARY' :
                    text.includes('FILE_RESELECT_NEW_CANARY') ? 'Replacement FILE_RESELECT_NEW_CANARY' :
                      text.includes('FIDELITY_SAFE_CANARY') ? 'Safe source FIDELITY_SAFE_CANARY' : 'අධ්‍යයන සංකල්පය.'],
          }],
        };
        // A read-only stub: simulate transport returning valid parsed JSON with no terminal metadata.
        const envelope: PdfStudyProviderResponse = missingTerminal
          ? JSON.parse(JSON.stringify({response: content})) : {finishReason: 'STOP', response: content};
        const lane: DelayLane | undefined = providerMode === 'held' ? 'default' :
          providerMode !== 'reselection' ? undefined : text.includes('FILE_RESELECT_OLD_CANARY') ? 'old' :
            text.includes('FILE_RESELECT_NEW_CANARY') ? 'replacement' : undefined;
        if (!lane) return Promise.resolve(envelope);
        signal.addEventListener('abort', () => setAborts(previous => previous + 1), {once: true});
        setHeld(previous => [...previous, lane]);
        return new Promise(resolve => {
          releases.current.set(lane, () => {
            resolve(envelope); // Deliberately simulate a late reply from a non-cooperative transport.
            setReleased(previous => [...previous, lane]);
            setHeld(previous => previous.filter(item => item !== lane));
            releases.current.delete(lane);
          });
        });
      },
    });
    runner.current = controller;
    void execute(controller);
  }

  function suggest() {
    if (!liveInput.current) return;
    const result = resolvePdfStudyNoteDestination(subjects, liveInput.current.scope, {
      kind: 'machine_hint', hint: {subject: scopeSubject.name, chapter: chapterLabel},
    });
    setDestinationMessage(result.status === 'blocked' ? 'Suggestion blocked: ' + result.reason : 'Suggestion requires confirmation');
  }

  const path = unitId ? {subjectId: scopeSubject.id, unitId, ...(chapterId ? {chapterId} : {})} : undefined;
  function confirm() {
    if (!liveInput.current || !path) return;
    const result = resolvePdfStudyNoteDestination(subjects, liveInput.current.scope, {kind: 'explicit', path});
    setDestination(result.status === 'ready' ? result : undefined);
    setDestinationMessage(result.status === 'ready' ?
      [result.display.subject, result.display.unit, result.display.chapter].filter(Boolean).join(' → ') :
      result.status === 'blocked' ? result.reason : 'Suggestion requires confirmation');
    setSaveMessage('');
  }

  function inspectHandoff() {
    if (!runner.current || !destination) return;
    const result = runner.current.prepareSave({subjects, currentDestination: path, binding: destination.binding});
    setSaveMessage(result.status === 'eligible' ? 'Eligible read-only handoff. Nothing saved.' :
      result.reason === 'destination' ? 'Destination blocked: ' + result.destination.reason : 'Handoff blocked: ' + result.reason);
  }

  function cancel() {
    routeSignal.current?.abort();
    setPreview(runner.current?.preview());
    setAcknowledged(false);
    setSaveMessage('');
  }

  const draft = preview?.status === 'active' ? preview.draft : undefined;
  const busy = loading || (preview?.status === 'active' && preview.generation === 'running');
  const markdown = draft ? formatPdfStudyNoteMarkdown(draft, {
    title: 'Study note preview',
    partialNotice: 'Partial preview. Some viewer pages did not produce a complete response.',
    exclusionLabel: range => 'PDF ' + range.start.sourceNumber + ' viewer page ' + range.start.pageNumber +
      (range.start.pageNumber === range.end.pageNumber ? '' : '–' + range.end.pageNumber) +
      ': ' + range.reason + ' (' + range.pageCount + ' page(s), ' + range.chunkCount + ' chunk(s))',
    sourceLabel: page => 'PDF ' + page.sourceNumber + ' · viewer page ' + page.pageNumber,
  }) : '';

  return <main style={{fontFamily: 'sans-serif', margin: '2rem', maxWidth: '65rem'}}>
    <h1>PDF notes read-only acceptance fixture</h1>
    <p>Local StudyFlow preview adapter, PDF.js extraction and an injected synthetic provider. This fixture cannot write Notes.</p>
    <label>Choose PDF files <input type="file" accept=".pdf,application/pdf" multiple onChange={event => void choose(event)} /></label>
    {loading && <p role="status">Reading PDFs locally…</p>}
    {error && <p role="alert">{error}</p>}
    <ul aria-label="Loaded PDFs">{sources.map((source, i) =>
      <li key={source.sourceId}>PDF {i + 1}: {source.fileName} ({source.pageCount} viewer pages)</li>)}</ul>
    {issues.some(issue => issue.reason === 'source_text_fidelity_loss') && <section aria-label="Source text fidelity review">
      <ul>{issues.filter(issue => issue.reason === 'source_text_fidelity_loss').map(issue =>
        <li key={issue.fileNumber + ':' + issue.viewerPage}>
          Source text fidelity loss: PDF {issue.fileNumber}, viewer page {issue.viewerPage} was withheld.
        </li>)}</ul>
    </section>}
    <button disabled={busy || sources.length === 0} onClick={start}>Generate preview</button>
    <button disabled={busy || preview?.status !== 'active' || !preview.budget.retryableBatches}
      onClick={() => {if (runner.current) void execute(runner.current);}}>Retry unaccepted batches</button>
    <button disabled={!runner.current || preview?.status !== 'active'} onClick={cancel}>Cancel preview</button>
    {held.map(lane => <button key={lane} onClick={() => releases.current.get(lane)?.()}>{delayButtons[lane]}</button>)}
    {released.includes('default') && <p>Late synthetic reply released.</p>}
    {released.includes('old') && <p>Old file synthetic reply released.</p>}
    {released.includes('replacement') && <p>Replacement file synthetic reply released.</p>}
    <p data-testid="run-status">{preview?.status === 'active' ? preview.generation : preview?.status ?? 'idle'}</p>
    {draft && <section aria-label="Coverage review">
      <p data-testid="coverage">{draft.accountedPageCount} of {draft.selectedPageCount} selected viewer pages accounted for</p>
      <ul>{draft.pages.filter(page => !['processed', 'excluded', 'blank', 'not_selected'].includes(page.status)).map(page =>
        <li key={page.ref.sourceId + ':' + page.ref.pageNumber}>
          PDF {page.ref.sourceNumber}, viewer page {page.ref.pageNumber}: {page.status}
        </li>)}</ul>
      <button disabled={busy || preview?.status !== 'active' || !preview.requiresPartialAcknowledgement || acknowledged}
        onClick={() => {if (preview && runner.current?.acknowledgePartial(preview)) setAcknowledged(true);}}>
        Acknowledge this partial preview
      </button>
    </section>}
    <section aria-label="Existing syllabus destination">
      <button disabled={!liveInput.current || busy} onClick={suggest}>Check chapter suggestion</button>
      <div>Subject: {scopeSubject.name}</div>
      <label>Unit <select aria-label="Unit" value={unitId} onChange={event => {
        setUnitId(event.target.value); setChapterId(''); setDestination(undefined); setSaveMessage('');
      }}><option value="">Choose an existing unit</option>
      {subjects[0].units?.map(unit => <option key={unit.id} value={unit.id}>{unit.title}</option>)}</select></label>
      <label>Chapter <select aria-label="Chapter" value={chapterId} onChange={event => {
        setChapterId(event.target.value); setDestination(undefined); setSaveMessage('');
      }}><option value="">Choose an existing chapter</option>
      {subjects[0].chapters.filter(chapter => chapter.unitId === unitId).map(chapter =>
        <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}</select></label>
      <button disabled={!path || !liveInput.current || busy} onClick={confirm}>Confirm destination</button>
      <button disabled={!destination || busy} onClick={inspectHandoff}>Check save handoff</button>
      <button disabled={!destination} onClick={() => {
        setSubjects(current => current.map(subject => ({...subject,
          chapters: subject.chapters.map(chapter => chapter.id === destination?.binding.path.chapterId
            ? {...chapter, unitId: 'private-fixture-first-unit-id'} : chapter),
        })));
        setSaveMessage('');
      }}>Simulate chapter moved</button>
      <p data-testid="destination">{destinationMessage}</p><p data-testid="handoff">{saveMessage}</p>
    </section>
    {markdown && <article aria-label="Generated study note"><ReactMarkdown>{markdown}</ReactMarkdown></article>}
    <pre data-testid="trace" hidden>{JSON.stringify(trace)}</pre>
    <pre data-testid="sources" hidden>{JSON.stringify(sources.map(({fileName,pageCount,contentSha256,sourceId,sourceVersion}) =>
      ({fileName,pageCount,contentSha256,sourceId,sourceVersion})))}</pre>
    <pre data-testid="aborts" hidden>{aborts}</pre>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
