import { usePhone } from '../shell/usePhone';
import { PhoneIntro } from '../shell/PhoneIntro';
import { CardQuestions } from '../subjects/SubjectPanels';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Ellipsis, Play, FolderTree, FileText } from 'lucide-react';
import './flashcards.css';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Progress } from '../ui/progress';
import { Badge } from '../ui/badge';
import { Card } from '../ui/card';
import { revealScroll } from '../ui/quietScroll';
import { Tabs } from "radix-ui";
import { WorkDialog, SubjectTag, tone } from '../work/Controls';
import { formatChartValue } from '../../utils/chartValue';
import { DeleteStudyItem } from '../DeleteStudyItem';
import { SyllabusResourceBrowser } from '../syllabus/SyllabusResourceBrowser';
import { SyllabusLinkPicker } from '../syllabus/SyllabusLinkPicker';
import { StudyGeneration } from '../../notes/StudyGeneration';
import { stripSyllabusNumberPrefix, syllabusLinkLabels } from '../../utils/syllabusHierarchy';
import React, { lazy, Suspense, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  Plus,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  ArrowLeft,
  Lightbulb,
  Sparkles,
  ChartNoAxesCombined,
  CalendarPlus,
  Upload,
  Download,
  AlertTriangle,
  ShieldCheck,
  Clock,
  Layers,
  X,
  Check,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../../assistant/AssistantContext';
import { localDay } from '../../domain/dateTime';
import type { ReviewRating } from '../../utils/studyLogic';
import { exportStudyFlowFlashcardsTsv, MAX_FLASHCARD_TEXT_BYTES, parseFlashcardText } from '../../utils/flashcardText';
import {
  analyzeSrsExamReadiness,
  analyzeSrsRetention,
  buildForgettingCurveSeries,
  planMicroReviewSessions,
  exportDeckToAnkiTsv,
  type ProposedMicroReview,
  type RetentionRiskLevel,
} from '../../utils/srsIntelligence';

const AssistantMarkdown = lazy(() => import('../../assistant/AssistantMarkdown'));

function formatHourCompact(hour: number): string {
  const whole = Math.floor(hour);
  const mins = Math.round((hour - whole) * 60);
  const period = whole >= 12 ? 'PM' : 'AM';
  const h12 = whole % 12 || 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

function RiskLabel({ risk }: { risk: RetentionRiskLevel }) {
  if (risk === 'at_risk') {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-rose-600 dark:text-rose-400 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        At Risk
      </span>
    );
  }
  if (risk === 'watch') {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Watch
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
      Safe
    </span>
  );
}

export const FlashcardsView: React.FC = () => {
  const phone = usePhone();
  const {
    decks,
    studyResourceToOpen,
    setStudyResourceToOpen,
    flashcards,
    subjects,
    exams,
    sessions,
    legacyCalendar,
    cardReviews,
    reviewFlashcard, undoReview,
    setCardDraftDeck,setActiveModal,
    pushToast,
    deleteDeck,
    deleteFlashcard,
    addDeck,
    updateDeckLinks,
    approveFlashcardMicroReviews,
    importFlashcardsBulk,
    getTaskWorkspaceEpoch,
  } = useApp();
  const { askPip } = useAssistant();

  const [drawer,setDrawer] = useState<'stats'|'generate'|null>(null);
  const [viewTab, setViewTab] = useState<'decks' | 'intelligence'>('decks');
  const [reviewSession, setReviewSession] = useState<{ deckId: string; ids?:string[]; epoch: number | undefined } | null>(null);
  const activeDeckId = reviewSession?.deckId;
  const [cardIndex, setCardIndex] = useState(0);
  const [undoIndex,setUndoIndex]=useState<number|null>(null);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [sessionDone, setSessionDone] = useState(false);
  const [reviewedInSession, setReviewedInSession] = useState(0);
  const [menu,setMenu] = useState('');
  const [organizingDeckId, setOrganizingDeckId] = useState<string | null>(null);

  const openReviewDeck = React.useCallback((deckId: string, ids?:string[]) => {
    setUndoIndex(null);
    setReviewSession({ deckId, ids, epoch:getTaskWorkspaceEpoch() });
    setCardIndex(0);
    setFlipped(false);
    setShowHint(false);
    setSessionDone(false);
    setReviewedInSession(0);
  }, [getTaskWorkspaceEpoch]);

  const openScheduledOrPractice=React.useCallback((id:string)=>{
    const due=flashcards.filter(c=>c.deckId===id && c.dueToday).map(c=>c.id);
    openReviewDeck(id,due.length?due:undefined);
  },[flashcards,openReviewDeck]);
  React.useEffect(() => {
    if (studyResourceToOpen?.route !== 'flashcards') return;
    if (decks.some(deck => deck.id === studyResourceToOpen.id)) openScheduledOrPractice(studyResourceToOpen.id);
    setStudyResourceToOpen(null);
  }, [decks, studyResourceToOpen, setStudyResourceToOpen, openScheduledOrPractice]);

  const deckCards = useMemo(() => activeDeckId ? flashcards.filter(c => c.deckId === activeDeckId && (!reviewSession?.ids || reviewSession.ids.includes(c.id))) : [],
    [flashcards, activeDeckId,reviewSession]);
  const currentCard = deckCards[cardIndex];
  const reviewOffer = useMemo(() => reviewSession && currentCard && !sessionDone
    ? { session: reviewSession, card: currentCard, index: cardIndex } : null,
  [reviewSession, currentCard, cardIndex, sessionDone]);
  const latestReviewOffer = useRef(reviewOffer);
  latestReviewOffer.current = reviewOffer;
  const consumedReviewOffer = useRef<typeof reviewOffer>(null);

  // Micro-review approval state
  const [pendingMicroReviews, setPendingMicroReviews] = useState<ProposedMicroReview[] | null>(null);
  const activeMicroReview = useRef<{ rows: ProposedMicroReview[]; epoch: number } | null>(null);
  const [selectedMicroIds, setSelectedMicroIds] = useState<Record<string, boolean>>({});

  // Local flashcard text import: only the latest open instance and file may own the preview.
  const [ankiOpen, setAnkiOpen] = useState(false);
  const [previewSource, setPreviewSource] = useState({ raw:'', version:0 });
  const ankiRaw = previewSource.raw;
  const [ankiTargetDeckId, setAnkiTargetDeckId] = useState<string>('__new__');
  const [ankiNewDeckTitle, setAnkiNewDeckTitle] = useState('Imported Anki Deck');
  const [ankiNewDeckSubjectId, setAnkiNewDeckSubjectId] = useState<string>(subjects[0]?.id ?? '');
  const [ankiChecked, setAnkiChecked] = useState<Record<number, boolean>>({});
  const ankiFileRef = useRef<HTMLInputElement>(null);
  const fileReadVersion = useRef(0);
  const importWorkspaceEpoch = useRef<number | undefined>(undefined);
  const importApproved = useRef(false);
  const destinationRef = useRef('__new__');
  const [filePending, setFilePending] = useState(false);
  const [fileError, setFileError] = useState('');
  React.useEffect(() => () => { fileReadVersion.current++; activeMicroReview.current = null; }, []);

  const todayIso = localDay(new Date());

  const srsAnalysis = useMemo(
    () => analyzeSrsExamReadiness(decks, flashcards, exams, subjects, todayIso),
    [decks, flashcards, exams, subjects, todayIso],
  );

  const forgettingCurve = useMemo(
    () => buildForgettingCurveSeries(flashcards, exams, todayIso, 14),
    [flashcards, exams, todayIso],
  );

  const textReview = useMemo(() => parseFlashcardText(ankiRaw), [ankiRaw]);
  const parsedAnkiCards = textReview.cards;

  const handleOpenAnkiModal = () => {
    const version = ++fileReadVersion.current;
    importApproved.current = false;
    importWorkspaceEpoch.current = getTaskWorkspaceEpoch();
    setFilePending(false);
    setFileError('');
    setPreviewSource({raw:'', version});
    destinationRef.current = '__new__';
    setAnkiTargetDeckId('__new__');
    setAnkiNewDeckTitle('Imported Flashcards');
    setAnkiNewDeckSubjectId(subjects[0]?.id ?? '');
    setAnkiChecked({});
    setAnkiOpen(true);
  };

  const closeAnkiModal = () => {
    fileReadVersion.current++;
    setAnkiOpen(false);
  };

  const handleAnkiTextChange = (nextText: string) => {
    const version = ++fileReadVersion.current;
    setFilePending(false);
    setFileError('');
    setPreviewSource({raw:nextText, version});
    setAnkiChecked({});
  };

  const handleAnkiFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const request = ++fileReadVersion.current;
    setPreviewSource({raw:'', version:request});
    setAnkiChecked({});
    setFileError('');
    setFilePending(true);
    try {
      if (!/\.(tsv|csv|txt)$/i.test(file.name)) throw new Error('Choose a UTF-8 .tsv, .csv or .txt file. Anki .apkg packages are not supported.');
      if (file.size > MAX_FLASHCARD_TEXT_BYTES) throw new Error('This file exceeds the 2 MiB flashcard import limit.');
      let text: string;
      try {
        const bytes = await file.arrayBuffer();
        text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      } catch {
        throw new Error('Could not read this file as UTF-8 plain text.');
      }
      if (request !== fileReadVersion.current) return;
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (baseName) setAnkiNewDeckTitle(baseName);
      setPreviewSource({raw:text, version:request});
    } catch (error) {
      if (request === fileReadVersion.current) setFileError((error as Error).message);
    } finally {
      if (request === fileReadVersion.current) setFilePending(false);
    }
  };

  const handleApproveAnkiImport = () => {
    if (filePending || fileError || textReview.error || importApproved.current ||
        previewSource.version !== fileReadVersion.current || destinationRef.current !== ankiTargetDeckId) return;
    if (importWorkspaceEpoch.current === undefined || importWorkspaceEpoch.current !== getTaskWorkspaceEpoch()) {
      setFileError('The workspace changed. Close this preview and open it again before importing.');
      return;
    }
    const approved = parsedAnkiCards.filter((_, idx) => ankiChecked[idx] !== false);
    if (!approved.length) return;
    let deckId = ankiTargetDeckId;
    if (deckId !== '__new__' && !decks.some(d => d.id === deckId)) {
      setFileError('The selected deck no longer exists. Close this preview and choose a current deck.');
      return;
    }
    importApproved.current = true;
    if (deckId === '__new__') {
      deckId = addDeck({
        title: ankiNewDeckTitle.trim() || 'Imported Flashcards',
        subjectId: subjects.some(subject => subject.id === ankiNewDeckSubjectId) ? ankiNewDeckSubjectId : '',
        description: textReview.format === 'studyflow' ? 'Imported from StudyFlow TSV' : 'Imported from text',
      });
    }
    importFlashcardsBulk(deckId, approved);
    closeAnkiModal();
  };

  const exportTextDeck = (deckId: string, deckTitle: string, format: 'studyflow' | 'anki') => {
    const cards = flashcards.filter(c => c.deckId === deckId);
    if (!cards.length) {
      pushToast('This deck has no cards to export');
      return;
    }
    let tsv: string;
    try {
      tsv = format === 'studyflow' ? exportStudyFlowFlashcardsTsv(cards) : exportDeckToAnkiTsv(cards);
    } catch (error) {
      pushToast((error as Error).message);
      return;
    }
    const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${deckTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'studyflow-deck'}-${format}.tsv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast(format === 'studyflow'
      ? `Exported ${cards.length} cards as StudyFlow TSV (card text only)`
      : `Exported ${cards.length} cards as Anki text (line breaks and tabs flattened)`);
  };

  const handlePlanMicroReviews = () => {
    const epoch = getTaskWorkspaceEpoch();
    if (epoch === undefined) {
      pushToast('The workspace is changing. Try planning micro-reviews again.');
      return;
    }
    const nowDate = new Date();
    const currentHour = nowDate.getHours() + nowDate.getMinutes() / 60;
    // Exam-readiness display does not change the existing placement policy.
    const plannerAnalysis = analyzeSrsRetention(decks, flashcards, exams, subjects, todayIso);
    const proposals = planMicroReviewSessions(plannerAnalysis.decks, sessions, localDay(nowDate), currentHour, 4);
    if (proposals.length === 0) {
      activeMicroReview.current = null;
      setPendingMicroReviews(null);
      pushToast('No micro-review suggestions fit the current schedule and review needs.');
      return;
    }
    const selection: Record<string, boolean> = {};
    proposals.forEach((p) => {
      selection[p.id] = true;
    });
    activeMicroReview.current = { rows: proposals, epoch };
    setPendingMicroReviews(proposals);
    setSelectedMicroIds(selection);
  };

  const cancelMicroReviews = () => {
    activeMicroReview.current = null;
    setPendingMicroReviews(null);
  };

  const handleApproveMicroReviews = async () => {
    const review = activeMicroReview.current;
    if (!review || review.rows !== pendingMicroReviews) return;
    const approved = review.rows.filter(row => selectedMicroIds[row.id]);
    if (!approved.length) {
      pushToast('Select at least one micro-review block to schedule');
      return;
    }
    // Consume the exact visible review synchronously; a second activation
    // cannot submit the batch again while React removes the panel.
    cancelMicroReviews();
    if (!await approveFlashcardMicroReviews(approved, review.epoch)) {
      pushToast('Nothing added. A selected time, deck or subject is no longer available. Check the Planner and review new suggestions.');
      return;
    }
    pushToast(`Added ${approved.length} micro-review block${approved.length === 1 ? '' : 's'} to your Study Planner.`);
  };

  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  if (activeDeckId) {
    const deck = decks.find((d) => d.id === activeDeckId);
    const sub = subjects.find((s) => s.id === deck?.subjectId);

    const handleRate = (rating: ReviewRating) => {
      if (!flipped || !reviewOffer || reviewOffer !== latestReviewOffer.current || consumedReviewOffer.current === reviewOffer) return;
      consumedReviewOffer.current = reviewOffer;
      if (!reviewFlashcard(reviewOffer.card, rating, reviewOffer.session.epoch)) {
        consumedReviewOffer.current = null;
        pushToast('This rating was not recorded. Check the current card or reopen the deck.');
        return;
      }
      setUndoIndex(cardIndex);
      setReviewedInSession((r) => r + 1);
      setFlipped(false);
      setShowHint(false);
      if (cardIndex + 1 >= deckCards.length) {
        setSessionDone(true);
        if (!phone) pushToast('Revision session completed!');
      } else {
        setCardIndex((i) => i + 1);
      }
    };

    const undoRating = undoIndex!==null && <Button variant="outline" size="sm" aria-label="Undo last rating" onClick={()=>{
      setUndoIndex(null);
      if(!undoReview(reviewSession.epoch)){pushToast('The deck changed. This rating can no longer be undone.');return}
      setCardIndex(undoIndex);setSessionDone(false);setShowHint(false);setFlipped(true);
      setReviewedInSession(n=>Math.max(0,n-1));
    }}>{phone?'Undo':'Undo last rating'}</Button>;

    return (
      <div className="work learning flash-review max-w-3xl mx-auto py-2 pb-8">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setReviewSession(null);
              setSessionDone(false);
              setCardIndex(0);
              setFlipped(false);
            }}
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="w-4 h-4" /> Back to decks
          </button>
          <div className="text-[12.5px] font-mono-num text-[var(--text-muted)]">
            {sub?.code} · {phone ? '' : 'Card '}{Math.min(cardIndex + 1, deckCards.length)} / {deckCards.length}
          </div>
          {phone && undoRating}
        </div>

        {phone && <PhoneIntro kind="flashcards">
          <h1>{deck?.title}</h1>
          <p>{reviewSession.ids ? 'Scheduled review' : 'Practice'} · Ratings set the next review</p>
        </PhoneIntro>}
        {!phone && <div className="flex flex-wrap gap-2 justify-between items-center text-sm text-[var(--text-secondary)]">
          <span>{reviewSession.ids ? 'Scheduled review' : 'Practice'} · Ratings update your review schedule.</span>
          {undoRating}
        </div>}
        {/* Progress Bar */}
        <Progress aria-label="Review progress" style={tone(sub?.color)}
          value={sessionDone ? 100 : Math.round((cardIndex / Math.max(1, deckCards.length)) * 100)} />

        {sessionDone || !currentCard ? (
          <div className="review-complete rounded-2xl p-10 text-center space-y-4" style={surfaceStyle}>
            <div
              className="w-12 h-12 rounded-full mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="font-display text-[20px] font-semibold text-[var(--text-primary)]">
              Revision Complete
            </h2>
            <p className="text-[13.5px] text-[var(--text-secondary)] max-w-md mx-auto">
              You reviewed <span className="font-mono-num font-semibold">{reviewedInSession}</span> cards in{' '}
              <strong className="text-[var(--text-primary)]">{deck?.title}</strong>. Spaced repetition intervals have been updated.
            </p>
            <div className="flex justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSessionDone(false); setUndoIndex(null);
                  setCardIndex(0);
                  setReviewedInSession(0);
                  setFlipped(false);
                }}
                className="px-4 py-2 rounded-lg text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                Review Again
              </button>
              <button
                type="button"
                onClick={() => setReviewSession(null)}
                className="px-4 py-2 rounded-lg text-[13px] font-medium"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Return to Library
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 3D Flipping Flashcard */}
            <div className="perspective-1200" key={currentCard.id}>
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                aria-describedby="visible-card-face"
                aria-label={flipped ? 'Show card front' : 'Flip card to reveal answer'}
                className={`relative w-full min-h-[320px] text-left preserve-3d transition-transform duration-500 cursor-pointer ${
                  flipped ? 'rotate-y-180' : ''
                }`}
              >
                {/* Front Face */}
                <div aria-hidden={flipped} id={!flipped?'visible-card-face':undefined}
                  className="absolute inset-0 backface-hidden rounded-2xl p-8 flex flex-col justify-between"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    boxShadow: 'var(--shadow-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                    <span>Question{!phone && ' · '+deck?.title}</span>
                    <span className="font-mono-num capitalize">{currentCard.mastery}</span>
                  </div>
                  <div onScroll={revealScroll} className="quiet-scroll overflow-y-auto font-display text-[19px] font-medium text-[var(--text-primary)] leading-snug text-center px-4 note-markdown">
                    <Suspense fallback={<span>{currentCard.front}</span>}>
                      <AssistantMarkdown text={currentCard.front} />
                    </Suspense>
                  </div>
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                    <span>{showHint && currentCard.hint ? `Hint: ${currentCard.hint}` : 'Tap to reveal the answer'}</span>
                    <span className="inline-flex items-center gap-1">
                      <RotateCw className="w-3.5 h-3.5" /> Flip
                    </span>
                  </div>
                </div>

                {/* Back Face */}
                <div aria-hidden={!flipped} id={flipped?'visible-card-face':undefined}
                  className="absolute inset-0 backface-hidden rotate-y-180 rounded-2xl p-8 flex flex-col justify-between"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--accent-border)',
                    boxShadow: 'var(--shadow-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--accent)' }}>
                    <span className="font-semibold">Answer</span>
                    <span className="font-mono-num text-[var(--text-muted)]">
                      Current interval: {currentCard.intervalDays}d
                    </span>
                  </div>
                  <div onScroll={revealScroll} className="quiet-scroll text-[15.5px] text-[var(--text-primary)] leading-relaxed text-center px-4 note-markdown overflow-y-auto max-h-[210px]">
                    <Suspense fallback={<span>{currentCard.back}</span>}>
                      <AssistantMarkdown text={currentCard.back} />
                    </Suspense>
                  </div>
                  <div className="text-center text-[11.5px] text-[var(--text-muted)]">
                    Select how well you recalled this card below
                  </div>
                </div>
              </button>
            </div>

            {/* Controls & Spaced Repetition Grading */}
            <div className="review-controls flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={cardIndex === 0}
                  onClick={() => {
                    setCardIndex((i) => Math.max(0, i - 1));
                    setFlipped(false); setShowHint(false);
                  }}
                  aria-label="Previous card"
                  className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-35"
                  style={surfaceStyle}
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={cardIndex >= deckCards.length - 1}
                  onClick={() => {
                    setCardIndex((i) => Math.min(deckCards.length - 1, i + 1));
                    setFlipped(false); setShowHint(false);
                  }}
                  aria-label="Next card"
                  className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-35"
                  style={surfaceStyle}
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <DeleteStudyItem key={currentCard.id} label="this flashcard" detail="" onDelete={() => {
                  setUndoIndex(null);deleteFlashcard(currentCard.id);
                  setCardIndex(Math.max(0, Math.min(cardIndex, deckCards.length - 2)));
                  setFlipped(false);
                  setShowHint(false);
                }} />
                {currentCard.hint && !flipped && (
                  <Button variant="outline" size="sm"
                    type="button"
                    onClick={() => setShowHint((h) => !h)}
                  >
                    <Lightbulb className="w-3.5 h-3.5" /> Hint
                  </Button>
                )}
              </div>

              {!flipped ? <Button className="min-h-11" onClick={e=>{if(e.detail<=1)setFlipped(true)}}>Reveal answer</Button> :
              <div key={JSON.stringify([currentCard.id,cardIndex,currentCard.reviewCount])} className="flash-ratings">
                {(
                  [
                    { id: 'again', label: 'Again', sub: '1d', color: '#E11D48' },
                    { id: 'hard', label: 'Hard', sub: `${Math.max(1, Math.round(currentCard.intervalDays * 1.2))}d`, color: '#D97706' },
                    { id: 'good', label: 'Good', sub: `${currentCard.intervalDays <= 1 ? 3 : Math.round(currentCard.intervalDays * currentCard.easeFactor)}d`, color: '#059669' },
                    { id: 'easy', label: 'Easy', sub: `${currentCard.intervalDays <= 1 ? 5 : Math.round(currentCard.intervalDays * currentCard.easeFactor * 1.3)}d`, color: 'var(--accent)' },
                  ] as const
                ).map((btn) => (
                  <Button variant="outline"
                    key={btn.id}
                    type="button"
                    // A second click in the same pointer gesture may land on
                    // the next card after the first rating advances the session.
                    onClick={event => { if (event.detail <= 1) handleRate(btn.id); }}
                    className="flash-rating"
                  >
                    <span style={{ color: phone ? `color-mix(in srgb, ${btn.color} 65%, var(--text-primary))` : btn.color }}>{btn.label}</span>
                    <span className="font-mono-num text-[10.5px] text-[var(--text-muted)]">{btn.sub}</span>
                  </Button>
                ))}
              </div>}
            </div>
          </>
        )}
      </div>
    );
  }

  const dueTotal = flashcards.filter((c) => c.dueToday).length;
  const today = new Date();
  const dateAt = (days: number) => {
    const date = new Date(today);
    date.setDate(date.getDate() + days);
    return date;
  };
  const reviewHistory = Array.from({ length: 7 }, (_, index) => {
    const date = dateAt(index - (today.getDay() + 6) % 7);
    return { day: date.toLocaleDateString(undefined, { weekday: 'short' }), reviewed: cardReviews[localDay(date)] ?? 0 };
  });
  const reviewedThisWeek = reviewHistory.reduce((total, day) => total + day.reviewed, 0);


  const ankiSelectedCount = parsedAnkiCards.filter((_, idx) => ankiChecked[idx] !== false).length;
  const microSelectedCount = (pendingMicroReviews ?? []).filter((p) => selectedMicroIds[p.id]).length;

  return (
    <div className="work learning fc-library pb-6">
      <header className="work-header">
        <PhoneIntro kind="flashcards">
          <h1>Flashcards</h1>
          <p><b>{dueTotal}</b> {dueTotal===1?'card':'cards'} due today across <b>{decks.length}</b> {decks.length===1?'deck':'decks'} ·{' '}
            <b>{srsAnalysis.overallRetentionToday}%</b> predicted recall today
            {srsAnalysis.atRisk7Day > 0 ? ` · ${srsAnalysis.atRisk7Day} at risk in 7 days` : ''}
          </p>
        </PhoneIntro>
        <div className="work-actions">
          <Button variant="ghost" size="icon-sm" title="Study stats" aria-label="Study stats" aria-expanded={drawer==='stats'} onClick={()=>setDrawer('stats')}><ChartNoAxesCombined/></Button>
          <Popover open={menu==='more'} onOpenChange={open=>setMenu(open?'more':'')}><PopoverTrigger asChild data-slot="button"><Button variant="outline" aria-label="More flashcard actions"><Ellipsis/>More</Button></PopoverTrigger>
          <PopoverContent align="end" className="work fc-menu">
          <Button variant="ghost" aria-label="Import flashcards"  onClick={()=>{setMenu('');handleOpenAnkiModal()}}><Upload />Import</Button>
          <Button variant="ghost"
            type="button"
            onClick={() => {setMenu('');
              askPip(
                'Generate 6 active-recall flashcards from my notes and save them into the best matching deck (or create a new deck if needed).',
                { openFloating: true },
              )}
            }
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} /> Ask Pip
          </Button>

          <Button variant="ghost" aria-label="Generate flashcards from notes" onClick={()=>{setMenu('');setDrawer('generate')}}><FileText/>Generate from notes</Button>
          </PopoverContent></Popover>
          <Button onClick={() => setActiveModal('create_flashcard')}><Plus />Add card</Button>
        </div>
      </header>

      <div className="fc-nav">
        <Tabs.Root className="subject-tabs work-scope" value={viewTab} onValueChange={v=>setViewTab(v as typeof viewTab)}>
          <Tabs.List aria-label="Flashcard view">
            <Tabs.Trigger value="decks">Decks</Tabs.Trigger>
            <Tabs.Trigger value="intelligence">Retention</Tabs.Trigger>
          </Tabs.List>
        </Tabs.Root>
      </div>
      {drawer && <WorkDialog sheet label={drawer==='stats'?'Study stats':'Generate flashcards from notes'} onDismiss={()=>setDrawer(null)}>
        <div className="fc-sheet">
          <header><h2>{drawer==='stats'?'Study stats':'Generate flashcards from notes'}</h2>
            <Button size="icon-sm" variant="ghost" aria-label="Close panel" onClick={()=>setDrawer(null)}><X/></Button>
          </header>
          <section className="quiet-scroll" onScroll={revealScroll}>
          {drawer==='generate' ? <StudyGeneration defaultOpen onDeckSaved={id=>{setDrawer(null);openReviewDeck(id)}}/> : (
          <div className="fc-stats"><h2>All decks</h2>
            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="mb-3">
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  Daily cards reviewed
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">{reviewedThisWeek} {reviewedThisWeek===1?'review':'reviews'} this week</p>
              </div>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart maxBarSize={44} data={reviewHistory} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="day" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: 'var(--chart-grid)', stroke: 'none' }}
                      contentStyle={{
                        backgroundColor: 'var(--bg-elevated)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 10,
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="reviewed" name="Cards Reviewed" fill="var(--accent)" radius={[5, 5, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl p-4 space-y-3" style={surfaceStyle}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  Upcoming reviews
                </h2>
                <button
                  type="button"
                  onClick={() => {setDrawer(null);setViewTab('intelligence')}}
                  className="text-[11.5px] font-medium hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  View retention
                </button>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] text-[12.5px]">
                {Array.from({ length: 4 }, (_, index) => {
                  const date = dateAt(index);
                  const day = localDay(date);
                  return {
                    label: index === 0
                      ? `Today (${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`
                      : index === 1
                        ? `Tomorrow (${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`
                        : date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
                    due: index === 0 ? dueTotal : flashcards.filter(card => card.nextReviewDate === day).length,
                    status: index === 0 ? (dueTotal?'Ready now':'Nothing due') : 'Scheduled',
                  };
                }).map((row) => (
                  <div key={row.label} className="py-2.5 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-[var(--text-primary)]">{row.label}</div>
                      <div className="text-[11.5px] text-[var(--text-muted)]">{row.status}</div>
                    </div>
                    <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                      {row.due} {row.due===1?'card':'cards'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}
          </section>
        </div>
      </WorkDialog>}
      {viewTab === 'intelligence' ? (
        <div className="fc-analytics space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="text-[12px] text-[var(--text-muted)]">Predicted recall today</div>
              <div className="mt-1 font-mono-num text-[24px] font-semibold text-[var(--text-primary)]">
                {srsAnalysis.overallRetentionToday}%
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                Across {flashcards.length} active cards
              </div>
            </div>

            <div className="rounded-xl p-4" style={surfaceStyle}>
              <div className="text-[12px] text-[var(--text-muted)]">Exam-day recall forecast</div>
              <div className="mt-1 text-[24px] font-semibold text-[var(--text-primary)]" style={{fontFamily:srsAnalysis.overallRetentionAtExam===null?undefined:"var(--font-mono)"}}>
                {srsAnalysis.overallRetentionAtExam === null ? 'No forecast' : `${srsAnalysis.overallRetentionAtExam}%`}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                {srsAnalysis.examCoverage.eligibleCards} of {srsAnalysis.examCoverage.totalCards} cards covered · assumes no further review
              </div>
            </div>

            <div className="rounded-xl p-4 flex items-center justify-between gap-3" style={surfaceStyle}>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">7-day review risk</div>
                <div className="mt-1 font-mono-num text-[24px] font-semibold text-rose-600 dark:text-rose-400">
                  {srsAnalysis.atRisk7Day}
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)] mt-0.5">
                  Below 65% projected recall in 7 days
                </div>
              </div>
              <button
                type="button"
                onClick={handlePlanMicroReviews}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                Schedule micro-reviews
              </button>
            </div>
          </div>

          {/* Pending Micro-Review Review & Approve Panel */}
          {pendingMicroReviews && pendingMicroReviews.length > 0 && (
            <div
              className="rounded-xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--accent)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                    Review proposed sessions
                  </h2>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Check each deck, subject and time. If any selected block is no longer available, nothing will be added.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      pendingMicroReviews.forEach((p) => {
                        next[p.id] = true;
                      });
                      setSelectedMicroIds(next);
                    }}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMicroIds({})}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[var(--border-subtle)] rounded-lg overflow-hidden" style={{ border: '1px solid var(--border-subtle)' }}>
                {pendingMicroReviews.map((item) => {
                  const checked = Boolean(selectedMicroIds[item.id]);
                  const mins = Math.round(item.durationHours * 60);
                  return (
                    <label
                      key={item.id}
                      className="flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-[var(--bg-surface-hover)] transition-colors"
                      style={{ backgroundColor: checked ? 'var(--accent-soft)' : 'transparent' }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedMicroIds((prev) => ({ ...prev, [item.id]: e.target.checked }))
                        }
                        className="mt-0.5 accent-[var(--accent)]"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {item.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--text-secondary)]">
                          <span className="font-mono-num">{item.date}</span> ·{' '}
                          <span className="font-mono-num">{formatHourCompact(item.startHour)} to {item.startHour + item.durationHours === 24
                            ? 'midnight' : formatHourCompact(item.startHour + item.durationHours)}</span> ({mins}m) ·{' '}
                          {item.subjectId ? subjects.find(subject => subject.id === item.subjectId)?.name ?? 'Subject unavailable' : 'No subject'} · {item.reason}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelMicroReviews}
                  className="px-3 py-1.5 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  style={{ border: '1px solid var(--border-subtle)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={microSelectedCount === 0}
                  onClick={handleApproveMicroReviews}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium disabled:opacity-40 whitespace-nowrap"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <Check className="w-3.5 h-3.5" />
                  Approve selected ({microSelectedCount})
                </button>
              </div>
            </div>
          )}

          {/* 14-Day Forgetting Curve Chart */}
          <div className="rounded-xl p-4" style={surfaceStyle}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  14-day recall forecast
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Projected mean recall probability based on each card&apos;s SM-2 interval, ease factor, and review recency
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  askPip(
                    'Analyze my flashcard forgetting curves and upcoming exams, then propose micro-review blocks into my open calendar slots for me to review and approve.',
                    { openFloating: true },
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium whitespace-nowrap text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                style={{ border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-subtle)' }}
              >
                <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                Ask Pip to optimize schedule
              </button>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={forgettingCurve} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="dayLabel" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} unit="%" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                    formatter={(val, name) => [name === 'avgRetention' ? `${formatChartValue(val)}%` : val, name === 'avgRetention' ? 'Projected Recall' : 'At-Risk Cards']}
                    labelFormatter={(label, payload) => {
                      const pt = payload?.[0]?.payload as { date?: string; examTitles?: string[] } | undefined;
                      const examsText = pt?.examTitles?.length ? ` · Exam: ${pt.examTitles.join(', ')}` : '';
                      return `${label} (${pt?.date ?? ''})${examsText}`;
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="avgRetention"
                    name="avgRetention"
                    stroke="var(--accent)"
                    fill="var(--accent-soft)"
                    strokeWidth={2.25}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Deck Readiness Table */}
          <div className="rounded-xl overflow-hidden" style={surfaceStyle}>
            <div className="px-4 py-3 flex items-center justify-between" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                  Deck readiness and exam-day forecast
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Ranked by 7-day review risk. Exam-day forecasts use only the deck’s own upcoming exam.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-surface-subtle)', borderBottom: '1px solid var(--border-subtle)' }}>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Deck</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Next exam</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">Today</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">At exam</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">7-day risk</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)]">Status</th>
                    <th className="py-2.5 px-4 font-medium text-[var(--text-muted)] text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {srsAnalysis.decks.map((row) => (
                    <tr key={row.deckId} className="hover:bg-[var(--bg-surface-hover)] transition-colors">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-[var(--text-primary)]">{row.deckTitle}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {row.subjectCode} · {row.totalCards} cards · {row.dueTodayCount} due
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                        {row.nextExam ? (
                          <div>
                            <div className="text-[var(--text-primary)]">{row.nextExam.title}</div>
                            <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                              {row.nextExam.date} ({row.nextExam.daysUntilExam}d)
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)]">{row.activeSubject ? 'No upcoming exam' : 'No active subject'}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-[var(--text-primary)]">
                        {row.avgRetentionToday}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-[var(--text-primary)]">
                        {row.avgRetentionAtExam === null ? '—' : `${row.avgRetentionAtExam}%`}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-[var(--text-secondary)]">
                        {row.atRisk7Day}
                      </td>
                      <td className="py-2.5 px-4">
                        <RiskLabel risk={row.risk7Day} />
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={!flashcards.some(c=>c.deckId===row.deckId)} onClick={() => openScheduledOrPractice(row.deckId)}
                          className="px-2.5 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap"
                          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                        >
                          {flashcards.some(c=>c.deckId===row.deckId && c.dueToday)?'Review due':'Practice'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Most At-Risk Cards List */}
          {srsAnalysis.cards.filter((c) => c.risk7Day !== 'safe').length > 0 && (
            <div className="rounded-xl p-4 space-y-2.5" style={surfaceStyle}>
              <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                Cards at risk
              </h2>
              <div className="divide-y divide-[var(--border-subtle)]">
                {srsAnalysis.cards
                  .filter((c) => c.risk7Day !== 'safe')
                  .slice(0, 6)
                  .map((item) => (
                    <div key={item.card.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {item.card.front}
                        </div>
                        <div className="text-[11.5px] text-[var(--text-muted)]">
                          {item.subjectCode} · {item.deckTitle} · Stability{' '}
                          <span className="font-mono-num">{item.stabilityDays}d</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
                          {item.retentionAfter7Days}% in 7 days
                        </span>
                        <RiskLabel risk={item.risk7Day} />
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Deck Library */}
          <SyllabusResourceBrowser
            subjects={subjects}
            resources={decks}
            label="decks"
            createLabel="New deck"
            onCreate={(subject, chapterId) => {
              const chapter = subject.chapters.find((ch) => ch.id === chapterId);
              if (chapter) {
                addDeck({
                  title: `${stripSyllabusNumberPrefix(chapter.title)} Deck`,
                  subjectId: subject.id,
                  description: '',
                  syllabusLinks: { chapterIds: [chapterId] },
                });
              }
            }}
            matchesContent={(deck,q)=>flashcards.some(c=>c.deckId===deck.id && [c.front,c.back,c.hint].some(v=>v?.toLowerCase().includes(q)))}
            render={(deck, displayTitle,query) => {
              const sub = subjects.find((s) => s.id === deck.subjectId);
              const cards = flashcards.filter((c) => c.deckId === deck.id);
              const due = cards.filter((c) => c.dueToday).length;
              const deckSrs = srsAnalysis.decks.find((d) => d.deckId === deck.id);
              const linkLabels = syllabusLinkLabels(sub, deck.syllabusLinks);
              const isOrganizing = organizingDeckId === deck.id;

              const matches = query && ![deck.title,displayTitle].some(v=>v.toLowerCase().includes(query))
                ? cards.filter(c=>[c.front,c.back,c.hint].some(v=>v?.toLowerCase().includes(query))) : cards;
              const recall = !cards.length?undefined:deckSrs?.avgRetentionToday ?? (legacyCalendar?undefined:deck.retentionRate);
              return (
                <Card className="subject-panel fc-deck">
                  <details key={query} open={!!query}>
                    <summary>
                      <ChevronRight className="twist"/>
                      <span className="fc-name">
                        <strong dir="auto">{displayTitle}</strong>
                        <span><SubjectTag subject={sub}/>
                          <span>{matches.length!==cards.length?matches.length+' of ':''}{cards.length} {cards.length===1?'card':'cards'} · {due} due</span>
                        </span>
                      </span>
                      <span className="fc-recall" title="Estimated chance of remembering these cards today, based on past reviews"><b>{recall==null?'—':recall+'%'}</b> recall
                        <Progress value={recall??0} aria-label="Predicted recall"/>
                      </span>
                    </summary>
                    <div className="fc-info">
                      {deck.description&&<p>{deck.description}</p>}
                      <span><Layers size={14}/>{linkLabels.filter(label=>!displayTitle.includes(label)).join(' · ')||(!linkLabels.length?'No syllabus links':'Linked to syllabus')}</span>
                      {!!deckSrs?.atRisk7Day&&<span>{deckSrs.atRisk7Day} at risk in 7 days</span>}
                      {!cards.length&&<span>No cards yet</span>}
                    </div>
                    <CardQuestions visible={matches}/>
                  </details>
                  <div className="fc-buttons">
                    <Button size="sm" variant={due?'default':'outline'} title={!cards.length?'Add the first card to this deck':due?'Review scheduled cards':'Practice all cards. Ratings update the schedule.'}
                      onClick={()=>{if(cards.length)openScheduledOrPractice(deck.id);else{setCardDraftDeck(deck.id);setActiveModal('create_flashcard')}}}>
                      {!cards.length?<><Plus/>Add first card</>:due?<><Clock/>Review due ({due})</>:<><Play/>Practice</>}
                    </Button>
                    <Popover open={menu===deck.id} onOpenChange={v=>setMenu(v?deck.id:'')}>
                      <PopoverTrigger asChild data-slot="button"><Button variant="ghost" size="icon-sm" aria-label={'Actions for '+deck.title}><Ellipsis/></Button></PopoverTrigger>
                      <PopoverContent align="end" className="work fc-menu">
                        {!!due&&<Button variant="ghost" onClick={()=>{setMenu('');openReviewDeck(deck.id)}}><Play/>Practice all cards</Button>}
                        <Button variant="ghost" onClick={()=>{setMenu('');setOrganizingDeckId(deck.id)}}><FolderTree/>Organize syllabus</Button>
                        <Button variant="ghost" disabled={!cards.length} onClick={()=>{exportTextDeck(deck.id,deck.title,'studyflow');setMenu('')}}><Download/>StudyFlow TSV</Button>
                        <Button variant="ghost" disabled={!cards.length} onClick={()=>{exportTextDeck(deck.id,deck.title,'anki');setMenu('')}}><Download/>Anki TSV</Button>
                        <div className="resource-top"><DeleteStudyItem label={deck.title} detail=" and its cards" onDelete={()=>deleteDeck(deck.id)}/></div>
                      </PopoverContent>
                    </Popover>
                  </div>
                  {isOrganizing && <WorkDialog label="Organize syllabus" onDismiss={()=>setOrganizingDeckId(null)}>
                    <div className="p-4"><h2 className="mb-3">Organize syllabus</h2>
                      <SyllabusLinkPicker
                        embedded
                        subjects={subjects}
                        subjectId={deck.subjectId}
                        onSubjectChange={(nextSubjectId) =>
                          updateDeckLinks(deck.id, nextSubjectId, undefined)
                        }
                        links={deck.syllabusLinks}
                        onChange={(links) => updateDeckLinks(deck.id, deck.subjectId, links)}
                        onDone={() => setOrganizingDeckId(null)}
                      />
                    </div>
                  </WorkDialog>}
                </Card>
              );
            }}
          />

        </>
      )}

      {/* Flashcard text import preview */}
      {ankiOpen && (
        <WorkDialog label="Import Flashcards" onDismiss={closeAnkiModal}>
          <div className="flash-import max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 flex items-center justify-between" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <div>
                <h2 className="font-display text-[15.5px] font-semibold text-[var(--text-primary)]">
                  Import flashcards (TSV / CSV)
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Upload StudyFlow TSV, Anki text, or CSV. Review the cards and choose a destination. Review history is not imported.
                </p>
              </div>
              <button
                type="button"
                onClick={closeAnkiModal}
                aria-label="Close flashcard importer"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div onScroll={revealScroll} className="quiet-scroll p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-[12px]">
                  <span className="text-[var(--text-secondary)] font-medium">Destination Deck</span>
                  <select
                    value={ankiTargetDeckId}
                    onChange={(e) => { destinationRef.current = e.target.value; setAnkiTargetDeckId(e.target.value); }}
                    className="w-full h-9 px-2.5 rounded-lg text-[12.5px]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="__new__">+ Create new deck</option>
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>

                {ankiTargetDeckId === '__new__' && (
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)] font-medium">New Deck Title</span>
                    <input
                      type="text"
                      value={ankiNewDeckTitle}
                      onChange={(e) => setAnkiNewDeckTitle(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg text-[12.5px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </label>
                )}

                {ankiTargetDeckId === '__new__' && (
                  <label className="block space-y-1 text-[12px]">
                    <span className="text-[var(--text-secondary)] font-medium">Subject</span>
                    <select
                      value={ankiNewDeckSubjectId}
                      onChange={(e) => setAnkiNewDeckSubjectId(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg text-[12.5px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="">General</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} · {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Paste TSV / CSV or upload file
                  </span>
                  <input
                    ref={ankiFileRef}
                    type="file"
                    accept=".tsv,.csv,.txt"
                    className="hidden"
                    onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void handleAnkiFileUpload(file); }}
                  />
                  <button
                    type="button"
                    onClick={() => ankiFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                    style={{ border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <Upload className="w-3 h-3" /> Choose .tsv / .csv / .txt
                  </button>
                </div>
                <textarea
                  rows={4}
                  aria-label="Flashcard TSV or CSV text"
                  value={ankiRaw}
                  onChange={(e) => handleAnkiTextChange(e.target.value)}
                  placeholder={'Front\\tBack\\tOptional Hint\nTime complexity of Merge Sort\\tO(n log n)\\tDivide and conquer'}
                  className="w-full rounded-lg p-3 text-[12.5px] font-mono resize-y"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              {filePending && <p role="status">Reading file…</p>}
              {(fileError || textReview.error) && <div role="alert" className="text-sm text-rose-600 dark:text-rose-400">
                <p>{fileError || textReview.error}</p>
              </div>}
              {ankiRaw && !filePending && !fileError && !textReview.error && <p className="text-[12px] text-[var(--text-secondary)]">
                {textReview.format === 'studyflow' ? 'StudyFlow TSV · card text only' : 'Anki / legacy text · card text only'}
              </p>}
              {textReview.notices.map(notice => <p key={notice} className="text-[12px] text-[var(--text-secondary)]">{notice}</p>)}
              {parsedAnkiCards.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Preview & Approve (<span className="font-mono-num">{ankiSelectedCount}</span> / {parsedAnkiCards.length} selected)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const all: Record<number, boolean> = {};
                          parsedAnkiCards.forEach((_, idx) => {
                            all[idx] = true;
                          });
                          setAnkiChecked(all);
                        }}
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const none: Record<number, boolean> = {};
                          parsedAnkiCards.forEach((_, idx) => {
                            none[idx] = false;
                          });
                          setAnkiChecked(none);
                        }}
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div onScroll={revealScroll} className="quiet-scroll max-h-52 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg" style={{ border: '1px solid var(--border-subtle)' }}>
                    {parsedAnkiCards.map((card, idx) => {
                      const checked = ankiChecked[idx] !== false;
                      return (
                        <label
                          key={`${idx}-${card.front.slice(0, 24)}`}
                          className="flex items-start gap-2.5 px-3 py-2 text-[12px] cursor-pointer hover:bg-[var(--bg-surface-hover)]"
                        >
                          <Checkbox checked={checked} aria-label={card.front}
                            onCheckedChange={value => setAnkiChecked(prev => ({ ...prev, [idx]: value === true }))} />
                          <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                            <div className="font-medium text-[var(--text-primary)]">{card.front}</div>
                            <div className="text-[var(--text-secondary)]">{card.back}</div>
                            {card.hint && <div className="text-[11px] text-[var(--text-muted)]">Hint: {card.hint}</div>}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3 flex items-center justify-end gap-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <button
                type="button"
                onClick={closeAnkiModal}
                className="px-3.5 py-1.5 rounded-lg text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={ankiSelectedCount === 0 || filePending || Boolean(fileError || textReview.error)}
                onClick={handleApproveAnkiImport}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12.5px] font-medium disabled:opacity-40 whitespace-nowrap"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Check className="w-3.5 h-3.5" />
                Approve & Import ({ankiSelectedCount})
              </button>
            </div>
          </div>
        </WorkDialog>
      )}
    </div>
  );
};
