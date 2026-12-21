import { SyllabusLinkPicker } from '../components/syllabus/SyllabusLinkPicker';
import type { SyllabusLinks } from '../utils/syllabusHierarchy';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Check,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAssistant } from '../assistant/AssistantContext';
import { CHAT_LIMITS } from '../assistant/protocol';
import type { NoteItem } from '../types/studyflow';
import { projectStudyGenerationNote } from './studyGenerationNoteSources';
import {
  createStudyGenerationScopeCatalog, resolveStudyGenerationScope,
  MAX_STUDY_GENERATION_SOURCE_CHARACTERS, type StudyGenerationScopeChoice,
} from './studyGenerationScope';
import { readGeneratedCards, readGeneratedQuestions, type GeneratedCard } from './generatedStudyItems';

interface StudyGenerationProps {
  quiz?: boolean;
  defaultOpen?: boolean;
  onQuizCreated?: (quizId: string) => void;
  onDeckSaved?: (deckId: string) => void;
}

export function StudyGeneration({
  quiz = false,
  defaultOpen = false,
  onQuizCreated,
  onDeckSaved,
}: StudyGenerationProps) {
  const { notes, decks, subjects, selectedNoteId, route, addDeck, addQuiz, addFlashcard, pushToast } = useApp();
  const { generate, cooldown,settings,online,configured,openSettings } = useAssistant();
  const ready=online && configured.includes(settings.provider);

  const [open, setOpen] = useState(defaultOpen);
  const [noteId, setNoteId] = useState(() => selectedNoteId || notes[0]?.id || '');
  const [selectedScope, setSelectedScope] = useState<StudyGenerationScopeChoice>();
  const [deckMode, setDeckMode] = useState<'existing' | 'new'>('new');
  const [deckId, setDeckId] = useState(() => decks[0]?.id ?? '');
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [quizTitle, setQuizTitle] = useState('');
  const [difficulty, setDifficulty] = useState<'Standard' | 'Challenge' | 'Exam Level'>('Standard');
  const [count, setCount] = useState(5);
  const [kind, setKind] = useState<'mixed' | 'mcq' | 'multi' | 'short'>('mixed');
  const [draftCards, setCards] = useState<GeneratedCard[]>([]);
  const [cardBinding, setCardBinding] = useState<object>();
  const [createdQuiz, setCreatedQuiz] = useState<{id: string; binding: object}>();
  const inFlight = useRef<symbol | undefined>(undefined);
  const consumedCards = useRef<GeneratedCard[] | undefined>(undefined);
  const liveBinding = useRef<object | undefined>(undefined);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {mounted.current = false;};
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Keep selected note & deck in sync if notes/decks change
  useEffect(() => {
    if (!noteId || !notes.some((n) => n.id === noteId)) {
      const next = notes.find((n) => n.id === selectedNoteId)?.id ?? notes[0]?.id ?? '';
      setNoteId(next);
      setSelectedScope(undefined);
    }
  }, [notes, noteId, selectedNoteId]);

  useEffect(() => {
    if (!deckId || !decks.some((d) => d.id === deckId)) {
      setDeckId(decks[0]?.id ?? '');
    }
    if (!decks.length) setDeckMode('new');
  }, [decks, deckId]);

  const note = notes.find((n) => n.id === noteId);
  const [linkOverride, setLinkOverride] = useState<{note: NoteItem; links: SyllabusLinks}>();
  const syllabusLinks = linkOverride?.note === note ? linkOverride?.links : note?.syllabusLinks;
  const sourceSubject = subjects.find(subject => subject.id === note?.subjectId);
  const targetDeck = deckMode === 'existing' ? decks.find(deck => deck.id === deckId) : undefined;
  const catalog = useMemo(() => note ? createStudyGenerationScopeCatalog(
    projectStudyGenerationNote(note, crypto.randomUUID()),
    Math.min(MAX_STUDY_GENERATION_SOURCE_CHARACTERS, CHAT_LIMITS.context),
  ) : undefined, [note]);
  const selection = useMemo(() => catalog ? resolveStudyGenerationScope(catalog, selectedScope) : undefined,
    [catalog, selectedScope]);
  const confirmed = selection?.status === 'ready' ? selection : undefined;
  const binding = useMemo(() => ({
    open, route, quiz, note, catalog, confirmed, sourceSubject, syllabusLinks, targetDeck,
    deckMode, newDeckTitle, quizTitle, difficulty, kind, count,
  }), [open, route, quiz, note, catalog, confirmed, sourceSubject, syllabusLinks, targetDeck,
    deckMode, newDeckTitle, quizTitle, difficulty, kind, count]);
  useLayoutEffect(() => {
    liveBinding.current = binding;
    return () => {liveBinding.current = undefined;};
  }, [binding]);
  const cards = cardBinding === binding ? draftCards : [];
  const createdQuizId = createdQuiz?.binding === binding ? createdQuiz?.id : undefined;
  const canGenerate = Boolean(open && note && confirmed && (!note.subjectId || sourceSubject && !sourceSubject.archived)) &&
    (quiz || (deckMode === 'new' ? Boolean(newDeckTitle.trim() || note?.title) : Boolean(targetDeck))) &&
    Number.isInteger(count) && count >= 1 && count <= 20;
  const blockedFullScope = catalog?.entireNoteText;
  const knownUnsafePages = catalog?.pdfCoverage.reduce((total, pdf) =>
    total + pdf.unreadableViewerPages.length + (pdf.missingViewerPageCount ?? 0), 0) ?? 0;

  const handleGenerate = async () => {
    if (!ready || !note || !catalog || !canGenerate || inFlight.current || liveBinding.current !== binding) return;
    // The Generate gesture confirms this exact selected context. No implicit fallback.
    const exact = resolveStudyGenerationScope(catalog, selectedScope);
    if (exact.status !== 'ready') return;
    const operation = Symbol('study-generation-request');
    inFlight.current = operation;
    const isCurrent = () => inFlight.current === operation && liveBinding.current === binding && mounted.current;
    setBusy(true);
    setError('');
    setCreatedQuiz(undefined);
    setCards([]);
    setCardBinding(undefined);
    try {
      if (quiz) {
        const result = await generate(
          'practice',
          `Generate ${count} ${kind} practice test questions strictly grounded in the provided note excerpt. Write chemical formulas cleanly with Unicode subscripts/superscripts (e.g., Na₂CO₃) and use standard KaTeX $...$ only for equations. Return an items array where each item has type (mcq, multi, or short), prompt, options (4 choices for mcq/multi), answer (exact option string for mcq, array of exact option strings for multi, concise expected answer for short), and explanation with evidence. For short questions also include a concise rubric string.`,
          exact.text,
        );
        if (!isCurrent()) return;
        const questions = readGeneratedQuestions(result, note.title, count, kind);
        const finalTitle = quizTitle.trim() || `${note.title} Practice Test`;
        const id = crypto.randomUUID();
        if (!isCurrent()) return;
        addQuiz({
          id,
          title: finalTitle,
          subjectId: note.subjectId,
          durationMinutes: Math.max(5, questions.length * 2),
          difficulty,
          questions,
          sourceNoteId: note.id,
          syllabusLinks,
          sourceSection: exact.sourceSection,
        });
        setCreatedQuiz({id, binding});
        pushToast(`Practice test ready (${questions.length} questions)`);
        return;
      }

      const result = await generate(
        'flashcards',
        `Generate ${count} high-yield active-recall flashcards strictly grounded in the provided note excerpt. Write chemical formulas cleanly with Unicode subscripts/superscripts (e.g., Na₂CO₃) and use KaTeX $...$ only for math equations. Return an items array of objects with concise front (question/prompt) and back (clear answer) strings.`,
        exact.text,
      );
      if (!isCurrent()) return;
      const reviewed = readGeneratedCards(result, count);
      if (!isCurrent()) return;
      setCards(reviewed);
      setCardBinding(binding);
    } catch (e) {
      if (isCurrent()) setError(e instanceof Error ? e.message : 'Could not generate study items. Try again.');
    } finally {
      if (inFlight.current === operation) {
        inFlight.current = undefined;
        if (mounted.current) setBusy(false);
      }
    }
  };

  const handleSaveCards = () => {
    if (!note || !confirmed || !open || !mounted.current || liveBinding.current !== binding || cardBinding !== binding ||
      inFlight.current || consumedCards.current === draftCards || !cards.length ||
      (note.subjectId && (!sourceSubject || sourceSubject.archived)) ||
      cards.some((c) => !c.front.trim() || !c.back.trim())) return;
    consumedCards.current = draftCards;
    let targetDeckId = targetDeck?.id;
    if (deckMode === 'new') {
      const title = newDeckTitle.trim() || `${note.title} Deck`;
      targetDeckId = addDeck({
        title,
        subjectId: note.subjectId,
        syllabusLinks,
        description: `Generated from note: ${note.title}`,
      });
      setDeckId(targetDeckId);
      setDeckMode('existing');
    }
    if (!targetDeckId) return;
    for (const card of cards) {
      addFlashcard({
        front: card.front.trim(),
        back: card.back.trim(),
        deckId: targetDeckId,
        hint: note.title,
      });
    }
    const savedCount = cards.length;
    setCards([]);
    setCardBinding(undefined);
    pushToast(`Saved ${savedCount} flashcards to deck`);
    onDeckSaved?.(targetDeckId);
  };

  const inputClass =
    'w-full rounded-lg px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none transition-colors';
  const inputStyle = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
  };

  return (
    <section
      className="rounded-xl overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: open ? '1px solid var(--accent-border)' : '1px solid var(--border-subtle)',
        boxShadow: 'var(--shadow-subtle)',
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              {quiz ? 'Generate practice test from notes' : 'Generate flashcards from notes'}
            </div>
            <div className="text-[11.5px] text-[var(--text-muted)] truncate">
              {quiz
                ? 'Turn any study note or PDF section into a timed MCQ and short-answer quiz'
                : 'Convert your notes into spaced-repetition flashcards and save to an existing or new deck'}
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[12px] font-medium shrink-0" style={{ color: 'var(--accent)' }}>
          {open ? 'Hide' : 'Configure'}
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4 pt-3 space-y-3.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
          {!ready&&<div role="status" className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[var(--accent-soft)] text-sm">
            {online?'Connect a provider to generate from notes.':'Generation requires an internet connection.'}
            {online&&<button type="button" className="rounded-md bg-[var(--accent)] text-[var(--accent-fg)] font-medium px-3 py-2" onClick={openSettings}>Configure Pip</button>}
          </div>}
          {notes.length === 0 ? (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              Add a note or upload a PDF/DOCX in Notes first, then generate {quiz ? 'practice tests' : 'flashcards'} from it here.
            </p>
          ) : (
            <fieldset className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1">
                  <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Source Note</span>
                  <select
                    aria-label="Source Note"
                    value={noteId}
                    onChange={(e) => {
                      setNoteId(e.target.value);
                      setSelectedScope(undefined);
                      setCards([]);
                      setCreatedQuiz(undefined);
                      setError('');
                    }}
                    className={inputClass}
                    style={inputStyle}
                  >
                    {notes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Scope / Section</span>
                  <select
                    aria-label="Scope / Section"
                    value={confirmed?.choice.id ?? ''}
                    onChange={(e) => {
                      setSelectedScope(catalog?.choices.find(option => option.id === e.target.value));
                      setCards([]);
                      setCreatedQuiz(undefined);
                      setError('');
                    }}
                    className={inputClass}
                    style={inputStyle}
                  >
                    <option value="">{catalog?.choices.length ? 'Choose source text' : 'No selectable source text'}</option>
                    {catalog?.choices.map(option => <option key={option.id} value={option.id}>
                      {option.label} (≈{option.contextCharacters.toLocaleString()} characters)
                    </option>)}
                  </select>
                </label>

                {quiz ? (
                  <>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Question Style</span>
                      <select
                        value={kind}
                        onChange={(e) => setKind(e.target.value as typeof kind)}
                        className={inputClass}
                        style={inputStyle}
                      >
                        <option value="mixed">Mixed (MCQ + Multi + Short)</option>
                        <option value="mcq">Multiple Choice (MCQ)</option>
                        <option value="multi">Multi-Select</option>
                        <option value="short">Short Answer (AI Graded)</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                        Questions & Level
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={count}
                          onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                          aria-label="Number of questions"
                          className="w-16 rounded-lg px-2 py-1.5 text-[12.5px] font-mono-num text-[var(--text-primary)] outline-none"
                          style={inputStyle}
                        />
                        <select
                          value={difficulty}
                          onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
                          aria-label="Difficulty"
                          className={`flex-1 ${inputClass}`}
                          style={inputStyle}
                        >
                          <option value="Standard">Standard</option>
                          <option value="Challenge">Challenge</option>
                          <option value="Exam Level">Exam Level</option>
                        </select>
                      </div>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Target Deck</span>
                      <select
                        aria-label="Target Deck"
                        value={deckMode === 'new' ? '__new__' : deckId}
                        onChange={(e) => {
                          if (e.target.value === '__new__') {
                            setDeckMode('new');
                          } else {
                            setDeckMode('existing');
                            setDeckId(e.target.value);
                          }
                        }}
                        className={inputClass}
                        style={inputStyle}
                      >
                        {decks.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                        <option value="__new__">+ Create new deck…</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">Cards to Generate</span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={count}
                        onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                        className={`${inputClass} font-mono-num`}
                        style={inputStyle}
                      />
                    </label>
                  </>
                )}
              </div>

              {blockedFullScope === 'over_cap' && <p className="text-[12px] text-[var(--text-secondary)]">
                The entire note text exceeds the {catalog?.cap.toLocaleString()}-character limit. Choose a heading, readable PDF page, or bounded excerpt.
              </p>}
              {blockedFullScope === 'unverified_sources' && <p className="text-[12px] text-[var(--text-secondary)]">
                PDF coverage is unverified. Choose explicitly from the readable cached pages or stored-note excerpts. Images and scans are not included.
              </p>}
              {knownUnsafePages > 0 && <p className="text-[12px] text-[var(--text-secondary)]">
                {knownUnsafePages} unreadable or missing PDF {knownUnsafePages === 1 ? 'page was' : 'pages were'} excluded.
              </p>}
              {confirmed && <details className="rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-[12px]">
                <summary className="cursor-pointer">Review exact source text (no images)</summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words">{confirmed.text}</pre>
              </details>}
              {busy && <p role="status" className="text-[12px] text-[var(--text-muted)]">
                Changing your source discards pending results; it does not stop an analysis already started.
              </p>}
              {(quiz || deckMode === 'new') && note && sourceSubject && <SyllabusLinkPicker
                subject={sourceSubject} links={syllabusLinks} onChange={links => setLinkOverride({note, links})}
              />}
              {/* Optional new deck name or custom quiz title */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                {quiz ? (
                  <label className="flex-1 min-w-[200px] space-y-1">
                    <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      Custom Test Title (optional)
                    </span>
                    <input
                      type="text"
                      value={quizTitle}
                      onChange={(e) => setQuizTitle(e.target.value)}
                      placeholder={note ? `${note.title} Practice Test` : 'Practice Test Title'}
                      className={inputClass}
                      style={inputStyle}
                    />
                  </label>
                ) : deckMode === 'new' ? (
                  <label className="flex-1 min-w-[200px] space-y-1">
                    <span className="block text-[11.5px] font-medium text-[var(--text-secondary)]">
                      New Deck Title
                    </span>
                    <input
                      type="text"
                      value={newDeckTitle}
                      onChange={(e) => setNewDeckTitle(e.target.value)}
                      placeholder={note ? `${note.title} Deck` : 'New Flashcard Deck'}
                      className={inputClass}
                      style={inputStyle}
                    />
                  </label>
                ) : (
                  <div className="text-[11.5px] text-[var(--text-muted)]">
                    Cards will be drafted for your review before saving to the selected deck.
                  </div>
                )}


                <button
                  type="button"
                  disabled={!ready || !canGenerate || busy || cooldown > 0}
                  onClick={() => void handleGenerate()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[12.5px] font-medium whitespace-nowrap transition-opacity disabled:opacity-45"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Generating…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      {quiz ? 'Generate practice test' : 'Generate flashcards'}
                    </>
                  )}
                </button>
              </div>

              {cooldown > 0 && (
                <p role="status" className="text-[12px] text-[var(--text-muted)] font-mono-num">
                  Rate limit cooldown — try again in {cooldown}s.
                </p>
              )}

              {error && (
                <p
                  role="alert"
                  className="rounded-lg px-3 py-2 text-[12px] text-rose-600 dark:text-rose-400"
                  style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                >
                  {error}
                </p>
              )}

              {/* Created Quiz Quick Start Banner */}
              {createdQuizId && (
                <div
                  className="rounded-xl p-3 flex flex-wrap items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    border: '1px solid var(--accent-border)',
                  }}
                >
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--text-primary)]">
                    <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                    Practice test created and added to your library.
                  </div>
                  {onQuizCreated && (
                    <button
                      type="button"
                      onClick={() => onQuizCreated(createdQuizId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium whitespace-nowrap"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <Play className="w-3.5 h-3.5" /> Start Test Now
                    </button>
                  )}
                </div>
              )}

              {/* Editable Draft Flashcards */}
              {cards.length > 0 && (
                <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                      Review Draft Flashcards ({cards.length})
                      <p className="text-[11.5px] text-[var(--text-muted)]">Source: {confirmed?.sourceSection}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCards((prev) => [...prev, { front: '', back: '' }])}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                        style={{ border: '1px solid var(--border-subtle)' }}
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Card
                      </button>
                      <button
                        type="button"
                        disabled={cards.some((c) => !c.front.trim() || !c.back.trim())}
                        onClick={handleSaveCards}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium disabled:opacity-45"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        <Check className="w-3.5 h-3.5" />
                        Save {cards.length} Cards
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[360px] overflow-y-auto pr-1">
                    {cards.map((c, i) => (
                      <div
                        key={i}
                        className="rounded-xl p-3 space-y-2"
                        style={{
                          backgroundColor: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                          <span className="font-mono-num font-semibold">Card {i + 1}</span>
                          <button
                            type="button"
                            onClick={() => setCards((prev) => prev.filter((_, j) => j !== i))}
                            className="inline-flex items-center gap-1 text-rose-500 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" /> Discard
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          aria-label={`Card ${i + 1} front`}
                          placeholder="Front (question or concept)"
                          value={c.front}
                          onChange={(e) =>
                            setCards((prev) => prev.map((v, j) => (j === i ? { ...v, front: e.target.value } : v)))
                          }
                          className="w-full rounded-lg p-2 text-[12.5px] text-[var(--text-primary)] outline-none resize-none"
                          style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
                        />
                        <textarea
                          rows={2}
                          aria-label={`Card ${i + 1} back`}
                          placeholder="Back (concise answer)"
                          value={c.back}
                          onChange={(e) =>
                            setCards((prev) => prev.map((v, j) => (j === i ? { ...v, back: e.target.value } : v)))
                          }
                          className="w-full rounded-lg p-2 text-[12.5px] text-[var(--text-primary)] outline-none resize-none"
                          style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          )}
        </div>
      )}
    </section>
  );
}
