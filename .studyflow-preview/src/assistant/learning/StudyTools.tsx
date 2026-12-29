import { canonicalJsonSha256 } from '../../domain/canonicalJson';
import ActionReview from '../intelligence/actions/ActionReview';
import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import RateTutor from '../intelligence/practice/RateTutor';
import { readLabels } from '../intelligence/evidence/passages';
import { EvidencePanel } from '../intelligence/evidence/EvidencePanel';
import { useAssistant } from '../AssistantContext';
import { useApp } from '../../context/AppContext';
import { GEMINI_CHAT_MODELS } from '../protocol';
import { recent } from '../outbound';
import { useUsageClock } from '../GeminiActivity';
import { Search } from './External';
import Lab from './Lab';
import LessonView from './LessonView';
import Review from './Review';
import {
  replyMaterial,
  related,
  styles,
  levels,
  preferences,
  defaults,
  requestFor,
  partialSteps,
  offlineLesson,
  readSteps,
  chooseModel,
  type Lesson,
  type Source,
} from './lesson';
import './tools.css';

type LessonRequest = { stop: () => void; checkpoint?: string };
const tabs = ['Learn', 'Graph & code', 'Review & plan'];
export default function StudyTools({ close, replyId }: { close: () => void; replyId?: string }) {
  const pip = useAssistant();
  const app = useApp();
  const policy = pip.learningPolicy;
  const key = 'studyflow.pip.learning.v1.' + pip.learningScope;
  const remember =
    app.preferences.pipMemoryEnabled !== false &&
    policy.memory &&
    !pip.active.temporary &&
    !pip.learningScope.startsWith('temporary.');
  const [prefs, setPrefs] = useState(() => (remember ? preferences(key) : defaults));
  const reply = policy.history ? pip.active.messages.find((m) => m.id === replyId) : undefined;
  const [initial] = useState(() =>
    reply && recent([reply]).length ? replyMaterial(reply.text.slice(0, 12000)) : '',
  );
  const snippet = initial.match(/`{3}(?:py|python)\s*\n([\s\S]*?)\n`{3}/i)?.[1];
  const formula = initial.match(/(?:^|\n)\s*(?:y|f\(x\))\s*=\s*([^\n]{1,300})(?:\n|$)/i)?.[1];
  const [tab, setTab] = useState(0);
  const [topic, setTopic] = useState('');
  const [text, setText] = useState(initial);
  const [label, setLabel] = useState(initial ? 'Pip reply' : '');
  const [references, setReferences] = useState<Source[]>([]);
  const [history, setHistory] = useState(false);
  const { evidence } = pip;
  const result = evidence.reviewPassages(topic);
  const binding = canonicalJsonSha256([
    pip.learningScope, pip.active.id, !!pip.active.temporary, replyId ?? null,
    result.pins.map(({ ref, text }) => [ref, text.slice(0, 3000)]),
  ]);
  // A reload creates a new blank chat and drops transient file handles.
  // Only explicitly opted-in, standalone steps can resume there. Never
  // reconstruct the file, a quote, a chat reference or permission to send.
  const standalone = !replyId && !pip.active.messages?.length && policy.files && !history &&
    result.pins.every(page=>page.key.id.startsWith('local-') && !app.notes.some(n=>n.id===page.key.id));
  const resumeScope = canonicalJsonSha256([pip.learningScope,policy,'standalone-steps-v1']);
  const previousBinding = useRef(binding);
  const pending = useRef<LessonRequest | undefined>(undefined);
  const [lesson, setLesson] = useState<Lesson>();
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState(false);
  const recoveryKey = key + '.session';
  const [checkpoint, setCheckpoint] = useState(false);
  const [cached, setCached] = useState<Lesson | undefined>(() => {
    if (!remember || !policy.history) return;
    try {
      const parsed = JSON.parse(sessionStorage.getItem(recoveryKey) ?? 'null');
      const reload = standalone && !result.pins.length && parsed?.resumeScope===resumeScope;
      if (typeof parsed?.title !== 'string' || (parsed.binding !== binding && !reload)) return;
      // Only plain step data is restored. Never restore provider instructions or grant write authority.
      const steps = readSteps(parsed, []);
      if (steps.length >= 2) return { title: parsed.title.slice(0, 180), steps };
    } catch {
      return undefined;
    }
  });
  function discard() {
    try {
      sessionStorage.removeItem(recoveryKey);
      setCached(undefined);
    } catch {
      setNotice('Unable to remove this session checkpoint.');
    }
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const now = useUsageClock();
  const model = chooseModel(prefs, pip.usage, pip.settings.geminiLimits, now);
  const prior = useMemo(
    () =>
      history && policy.history
        ? related(
            pip.active.messages.filter((m) => m.id !== replyId),
            topic,
          )
        : [],
    [history, policy.history, pip.active.messages, topic, replyId],
  );
  const sources = [
    ...(text.trim() ? [{ label: label || 'Pasted material', text }] : []),
    ...references,
    ...result.pins.map(page => ({ label: result.label(page.key), text: page.text.slice(0, 3000) })),
  ];
  const draft = requestFor(topic, prefs, sources, prior);
  const ready = pip.configured.includes('gemini') && pip.online && !pip.cooldown && model && !pip.busy;
  const title = topic.trim() || 'Study session';
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      pending.current = undefined;
      el.close();
    };
  }, []);
  function stopLesson() {
    const request = pending.current;
    if (!request) return;
    pending.current = undefined;
    request.stop();
    setRunning(false);
    setNotice('Generation stopped.');
    if (request.checkpoint) {
      setCached(undefined);
      try {
        if (sessionStorage.getItem(recoveryKey) === request.checkpoint)
          sessionStorage.removeItem(recoveryKey);
      } catch {
        setNotice('Unable to remove this session checkpoint.');
      }
    }
  }
  useLayoutEffect(() => {
    if (previousBinding.current === binding) return;
    previousBinding.current = binding;
    stopLesson();
    setPreview(false);
    setLesson(undefined);
    setCached(undefined);
    if (lesson || running || preview) setNotice('Source selection changed. Review the current material again.');
  }, [binding]);
  function dismiss() {
    if (running || loading) {
      setNotice('Wait for the current operation or stop generation first.');
      return;
    }
    if (
      (lesson || text || references.length) &&
      !window.confirm('Close Study Tools? Unsaved material and exam progress will be discarded.')
    )
      return;
    close();
  }
  function addPages(name: string, pages: { text: string; unreliableText?: boolean; fontFamily?: string }[],
    labels: (string | null)[] = []) {
    if (!dialog.current?.isConnected) return;
    setPreview(false);
    pip.evidence.openEvidenceFile({
      id: 'local-' + crypto.randomUUID(), updatedAt: new Date().toISOString(), title: name,
      content: '', pdf: { name, data: '', marks: [], pages: pages.map(({ text, unreliableText, fontFamily }, index) =>
        ({ text, unreliableText, fontFamily, printedLabel: labels[index] ?? null })) },
    }, topic);
    setNotice('Pin readable passages to include them. Opening a file replaces the previous selection.');
  }
  async function loadFile(file: File) {
    setLoading(true);
    try {
      if (file.size > 20000000) throw Error('Use a file under 20 MB.');
      setPreview(false);
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const { openPdf, readFileData, preparePages } = await import('../../notes/pdf');
        setNotice('Opening PDF…');
        const doc = await openPdf(await readFileData(file));
        try {
          // Extract only the text layer. Skip rendering and retaining every page as an image.
          const pages = await preparePages(doc, false, (n, count) =>
            setNotice('Reading page ' + n + ' of ' + count),
          );
          addPages(file.name, pages, await readLabels(doc));
          const empty = pages.filter((p) => !p.text.trim()).length;
          if (empty)
            setNotice(empty + ' pages without readable text skipped. Paste a transcript to include them.');
        } finally {
          await doc.destroy();
        }
        return;
      }
      const { convertUploadedFileToMarkdown } = await import('../../notes/fileToMarkdown');
      const doc = await convertUploadedFileToMarkdown(file, setNotice);
      addPages(file.name, doc.pdfSource?.pages ?? [{ text: doc.markdown }]);
    } catch (e) {
      setNotice(String(e));
    } finally {
      setLoading(false);
    }
  }
  function show(steps: Lesson['steps']) {
    if (steps.length < 2) throw Error('Pip returned too few valid steps. Try a more specific topic.');
    setLesson({ title, steps });
    setPreview(false);
    top.current?.scrollTo(0, 0);
  }
  async function generate() {
    if (!model || !ready || running || pending.current) return;
    const request: LessonRequest = { stop: pip.stop };
    pending.current = request;
    setRunning(true);
    top.current?.scrollTo(0, 0);
    setProgress(0);
    setNotice('');
    let body = '';
    let completed = 0;
    let storageFailed = false;
    try {
      const result = await pip.generateLesson(
        draft.prompt,
        draft.context,
        model.id,
        levels[prefs.depth],
        (chunk) => {
          if (pending.current !== request) return;
          body = chunk;
          setProgress(body.length);
          if (remember && policy.history && checkpoint && !storageFailed && chunk.includes('}')) {
            const steps = partialSteps(chunk, draft.excerpts);
            if (steps.length >= 2 && steps.length > completed) {
              const save = { title, steps: steps.map(({ quote, source, ...step }) => step) };
              try {
                const encoded = JSON.stringify({ ...save, binding, resumeScope: standalone ? resumeScope : undefined });
                sessionStorage.setItem(recoveryKey, encoded);
                request.checkpoint = encoded;
                setCached({ title, steps: readSteps(save, []) });
                completed = steps.length;
              } catch {
                storageFailed = true;
                setNotice('Session storage unavailable. Keep this dialog open.');
              }
            }
          }
        },
      );
      if (pending.current === request) show(readSteps(result, draft.excerpts));
    } catch (e) {
      if (pending.current !== request || (e instanceof Error && e.name === 'AbortError')) return;
      const steps = partialSteps(body, draft.excerpts);
      if (steps.length >= 2) show(steps);
      setNotice(
        (steps.length >= 2 ? 'Recovered ' + steps.length + ' complete steps. ' : '') +
          (e instanceof Error ? e.message : 'Generation interrupted.'),
      );
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setRunning(false);
      }
    }
  }
  return (
    <dialog
      ref={dialog}
      className="pip-study"
      aria-label="Study Tools"
      onCancel={(e) => {
        // React propagates cancel from nested review dialogs to this handler.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="st-line">
        <h2>Study Tools</h2>
        <button onClick={dismiss} aria-label="Close Study Tools">
          Close
        </button>
      </header>
      <nav className="st-line">
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={tab === i}
            disabled={i === 2 && !policy.study}
            onClick={() => {
              setTab(i);
              top.current?.scrollTo(0, 0);
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      <div ref={top} className="st-content">
        <div hidden={tab !== 0}>
          {running && (
            <div className="st-line">
              <span role="status">Generating · {progress} characters received</span>
              <button onClick={stopLesson}>Stop generation</button>
            </div>
          )}
          {notice && <p role="status">{notice}</p>}
          {lesson ? (
            <div className="st-stack">
              <div>
                <button
                  onClick={() => {
                    if (
                      window.confirm(
                        'Return to the editor? Unsaved lesson and exam progress will be discarded.',
                      )
                    )
                      setLesson(undefined);
                  }}
                >
                  Edit material
                </button>
              </div>
              {cached && <button onClick={discard}>Discard checkpoint</button>}
              <LessonView lesson={lesson} style={prefs.style} />
            </div>
          ) : (
            <fieldset className="st-stack" disabled={running || loading} onChange={() => setPreview(false)}>
              {cached && (
                <section>
                  <strong>Session checkpoint · {cached.title}</strong>
                  <small>
                    {cached.steps.length} steps available without source quotes. A new checkpoint will replace
                    this one.
                  </small>
                  <div className="st-line">
                    <button onClick={() => setLesson(cached)}>Restore steps</button>
                    <button onClick={discard}>Discard checkpoint</button>
                  </div>
                </section>
              )}
              {snippet && <button onClick={() => setTab(1)}>Review Python in Graph &amp; code</button>}
              {formula && (
                <button onClick={() => setTab(1)}>Explore this equation in Graph &amp; code</button>
              )}
              {initial && (
                <small>
                  From this Pip reply · up to 12,000 characters. Review or edit before sending. No request has
                  been made.
                </small>
              )}
              <label>
                Topic
                <input
                  value={topic}
                  placeholder="What would you like to learn?"
                  maxLength={180}
                  onChange={(e) => { setPreview(false); setTopic(e.target.value); }}
                />
              </label>
              <div className="st-grid">
                <label>
                  Teaching style
                  <select
                    value={prefs.style}
                    onChange={(e) => setPrefs({ ...prefs, style: e.target.value as typeof prefs.style })}
                  >
                    {Object.keys(styles).map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Reasoning
                  <select
                    value={prefs.depth}
                    onChange={(e) => setPrefs({ ...prefs, depth: e.target.value as typeof prefs.depth })}
                  >
                    {Object.keys(levels).map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Gemini model
                  <select value={prefs.model} onChange={(e) => setPrefs({ ...prefs, model: e.target.value })}>
                    <option value="auto">Auto · free tier</option>
                    {GEMINI_CHAT_MODELS.filter((m) => m.tier === 'free').map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <details>
                <summary>Personalize lessons</summary>
                <label>
                  Learning goal
                  <input
                    value={prefs.goal}
                    maxLength={240}
                    placeholder="For example, prepare me for A-level physics"
                    onChange={(e) => setPrefs({ ...prefs, goal: e.target.value })}
                  />
                </label>
                {remember ? (
                  <div className="st-line">
                    <button
                      onClick={() => {
                        try {
                          localStorage.setItem(key, JSON.stringify(prefs));
                          setNotice('Teaching preferences saved on this device.');
                        } catch {
                          setNotice('Could not save preferences.');
                        }
                      }}
                    >
                      Remember preferences
                    </button>
                    <button
                      onClick={() => {
                        localStorage.removeItem(key);
                        setPrefs(defaults);
                        setNotice('Teaching preferences cleared.');
                      }}
                    >
                      Forget preferences
                    </button>
                  </div>
                ) : (
                  <small>Preferences apply to this session only.</small>
                )}
              </details>
              <label>
                Study material
                <textarea
                  aria-label="Study material"
                  rows={5}
                  value={text}
                  maxLength={12000}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={
                    'Use a passage for gap questions or one pair per line.\nSpeed: distance divided by time\nAcceleration: change in velocity divided by time'
                  }
                />
              </label>
              <details>
                <summary>Research and sources</summary>
                <p>
                  Search opens your browser. Paste an excerpt above and identify its source below. Pip checks
                  quotes against your text, without fetching the page.
                </p>
                <Search query={topic} />
                <label>
                  Source title or URL
                  <input value={label} maxLength={300} onChange={(e) => setLabel(e.target.value)} />
                </label>
                <button
                  disabled={!text.trim() || !label.trim() || references.length >= 4 || text.length > 3000}
                  onClick={() => {
                    setReferences([...references, { text, label: label.trim() }]);
                    setText('');
                    setLabel('');
                    setPreview(false);
                  }}
                >
                  Keep excerpt and add another
                </button>
                <small>
                  Keep up to four named excerpts of 3,000 characters each. The current material is included
                  separately.
                </small>
              </details>
              {references.map((ref, i) => (
                <section key={i}>
                  <details>
                    <summary>
                      {ref.label} · {ref.text.length} characters
                    </summary>
                    <pre>{ref.text}</pre>
                  </details>
                  <button
                    onClick={() => {
                      setReferences(references.filter((_, index) => index !== i));
                      setPreview(false);
                    }}
                  >
                    Remove excerpt
                  </button>
                </section>
              ))}
              {policy.files && (
                <label>
                  Read a file locally (replaces selected sources)
                  <input
                    type="file"
                    accept=".pdf,.docx,.doc,.md,.txt"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void loadFile(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
              {(policy.notes || policy.files) && <>
                <EvidencePanel {...evidence} topic={topic} result={result} change={next => {
                  setPreview(false);
                  evidence.change(next);
                }} />
                {result.pins.length === 1 && <RateTutor assistance={pip.rateAssistance}
                  key={JSON.stringify([pip.learningScope, pip.active.id, pip.active.temporary,
                    policy.study, policy.notes, policy.files, result.pins[0].ref])}
                  source={result.pins[0]} profile={pip.learningScope}
                  notes={policy.notes} files={policy.files}
                  canSave={policy.study && !pip.active.temporary && pip.learningScope.startsWith('desktop.')}
                  read={() => {
                    const fresh = evidence.reviewPassages(topic).pins;
                    return fresh.length === 1 ? fresh[0] : undefined;
                  }} />}
                <small>Only pinned passages enter the lesson preview, up to 3,000 characters each.
                  Review mode applies to the offline evidence above. Lessons also use your pasted material.</small>
              </>}
              {policy.history && (
                <label>
                  <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
                  Include up to four relevant messages from this chat
                </label>
              )}
              <div className="st-line">
                <button
                  className="st-primary"
                  onClick={() => {
                    try {
                      setNotice('');
                      show(offlineLesson(title, sources).steps);
                    } catch (e) {
                      setNotice(String(e));
                    }
                  }}
                >
                  Build offline lesson
                </button>
                <button disabled={!topic.trim() && !sources.length} onClick={() => setPreview(!preview)}>
                  Preview Gemini request
                </button>
              </div>
              {remember && policy.history && (
                <label>
                  <input
                    type="checkbox"
                    checked={checkpoint}
                    onChange={(e) => setCheckpoint(e.target.checked)}
                  />
                  Keep completed Gemini steps in this workspace tab across reloads. Starts after two steps.
                  Answers may contain source text.
                </label>
              )}
              {preview && (
                <section>
                  <h3>
                    {model?.label ?? 'Configured limits reached'} · {prefs.depth}
                  </h3>
                  <p>
                    One online request. Google may use free-tier inputs and outputs to improve its products.
                    Billing depends on your project. Only the material below goes with lesson instructions and
                    language and tone settings.
                  </p>
                  <pre>{draft.prompt + '\n' + draft.context}</pre>
                  {ready ? (
                    <button className="st-primary" onClick={generate}>
                      Send to Gemini
                    </button>
                  ) : (
                    <small>
                      Check connectivity, Gemini setup, cooldown and configured limits in Settings.
                    </small>
                  )}
                </section>
              )}
            </fieldset>
          )}
        </div>
        <div hidden={tab !== 1}>
          <Lab active={tab === 1} formula={formula} snippet={snippet} />
        </div>
        {policy.study && (
          <div hidden={tab !== 2}>
            {tab === 2 && app.previewPipAction && !pip.active.temporary && pip.learningScope.startsWith("desktop.") && (
              <ActionReview key={JSON.stringify([pip.learningScope, pip.active.id, policy.notes])}
                profile={pip.learningScope} notes={policy.notes} />
            )}
            <Review />
          </div>
        )}
      </div>
    </dialog>
  );
}
