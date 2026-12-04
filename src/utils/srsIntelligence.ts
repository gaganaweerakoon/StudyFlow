import { parseFlashcardText } from './flashcardText';
import type { ExamItem, FlashcardDeck, FlashcardItem, StudySession, Subject } from '../types/studyflow';
import { findOpenSlotsForDay } from '../assistant/workspaceDiagnostics';
import { localDay } from '../assistant/workspaceContext';
import { plannerBlockStart } from './taskPlannerLink';

export type RetentionRiskLevel = 'safe' | 'watch' | 'at_risk';

export interface CardRetentionPrediction {
  card: FlashcardItem;
  deckTitle: string;
  subjectId: string;
  subjectCode: string;
  stabilityDays: number;
  retentionToday: number; // 0..100
  retentionAtExam: number; // 0..100
  nextExamTitle?: string;
  nextExamDate?: string;
  daysUntilExam?: number;
  risk: RetentionRiskLevel;
}

export interface DeckRetentionSummary {
  deckId: string;
  deckTitle: string;
  subjectId: string;
  subjectCode: string;
  totalCards: number;
  dueTodayCount: number;
  atRiskCount: number;
  avgRetentionToday: number;
  avgRetentionAtExam: number;
  nextExamTitle?: string;
  nextExamDate?: string;
  daysUntilExam?: number;
  risk: RetentionRiskLevel;
  recommendedMinutes: number;
}

export interface ForgettingCurvePoint {
  date: string;
  dayLabel: string;
  avgRetention: number;
  atRiskCount: number;
  examTitles: string[];
}

export interface ProposedMicroReview {
  id: string;
  deckId: string;
  deckTitle: string;
  subjectId: string;
  title: string;
  date: string;
  startHour: number;
  durationHours: number;
  atRiskCards: number;
  predictedRetention: number;
  reason: string;
}

export type ReviewedMicroReview = Readonly<Pick<ProposedMicroReview,
  'id' | 'deckId' | 'deckTitle' | 'subjectId' | 'title' | 'date' | 'startHour' | 'durationHours'>>;

type ReviewPlacement = Omit<StudySession, 'id'>;

/** Validate only the reviewed times: never call the solver or substitute a newer slot. */
export function validateMicroReviewBatch(
  reviewed: readonly ReviewedMicroReview[], decks: readonly FlashcardDeck[], subjects: readonly Subject[],
  calendar: readonly StudySession[], now: Date,
): ReviewPlacement[] | undefined {
  if (reviewed.length < 1 || reviewed.length > 4 || !Number.isFinite(now.getTime())) return;
  const today = localDay(now);
  const currentHour = now.getHours() + now.getMinutes() / 60 +
    now.getSeconds() / 3600 + now.getMilliseconds() / 3_600_000;
  const seen = new Set<string>();
  const placements: ReviewPlacement[] = [];
  const busy = [...calendar];
  for (const row of reviewed) {
    const matches = decks.filter(deck => deck.id === row.deckId);
    const deck = matches.length === 1 ? matches[0] : undefined;
    const end = row.startHour + row.durationHours;
    if (!row.id || seen.has(row.id) || !deck || deck.title !== row.deckTitle || deck.subjectId !== row.subjectId ||
        row.title !== `Micro-Review: ${row.deckTitle}` ||
        !Number.isFinite(plannerBlockStart(row.date, row.startHour)) ||
        !Number.isFinite(row.durationHours) || row.durationHours <= 0 || end > 24 ||
        row.date < today || (row.date === today && row.startHour < currentHour)) return;
    if (row.subjectId) {
      const matches = subjects.filter(subject => subject.id === row.subjectId);
      if (matches.length !== 1 || matches[0].archived) return;
    }
    // The same day-layout/missed filtering used by planning handles prior-day
    // overnight and non-counting sleep/free blocks. Half-open boundaries may touch.
    const open = findOpenSlotsForDay(busy,row.date,row.startHour,end,end - row.startHour);
    if (!open.some(slot => slot.startHour === row.startHour && slot.endHour === end)) return;
    const placement: ReviewPlacement = {
      date:row.date,
      dayIndex:(new Date(row.date + 'T00:00:00Z').getUTCDay() + 6) % 7,
      startHour:row.startHour,durationHours:row.durationHours,title:row.title,subjectId:row.subjectId,
      status:'upcoming',blockType:'study',countsTowardStudy:true,
    };
    seen.add(row.id);
    placements.push(placement);
    busy.push({...placement,id:row.id});
  }
  return placements;
}

function parseIsoDay(day: string): number {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : Date.now();
}

function addDaysIso(baseDay: string, offset: number): string {
  const d = new Date(`${baseDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function diffDays(fromDay: string, toDay: string): number {
  return Math.round((parseIsoDay(toDay) - parseIsoDay(fromDay)) / 86_400_000);
}

/**
 * Computes memory stability S (in days) using an Ebbinghaus / SM-2 hybrid curve.
 * Higher intervalDays, easeFactor, and mastery increase stability; lapses reduce it.
 */
export function computeCardStabilityDays(card: FlashcardItem): number {
  const baseInterval = Math.max(0.5, Number.isFinite(card.intervalDays) ? card.intervalDays : 1);
  const ease = Math.max(1.3, Math.min(3.2, Number.isFinite(card.easeFactor) ? card.easeFactor : 2.5));
  const masteryFactor = card.mastery === 'mature' ? 1.35 : card.mastery === 'learning' ? 0.95 : 0.65;
  const lapsePenalty = Math.max(0.45, 1 - (card.lapses ?? 0) * 0.12);
  // At t = intervalDays, target recall is ~85% => S ~= interval / -ln(0.85) ≈ interval * 6.15 scaled by ease & mastery
  const stability = baseInterval * (ease / 2.2) * masteryFactor * lapsePenalty * 3.8;
  return Math.max(0.8, Math.round(stability * 100) / 100);
}

/**
 * Estimates days since the card was last reviewed based on lastReviewedAt or nextReviewDate/intervalDays.
 */
export function estimateDaysSinceReview(card: FlashcardItem, todayStr: string): number {
  if (card.lastReviewedAt) {
    const day = card.lastReviewedAt.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return Math.max(0, diffDays(day, todayStr));
    }
  }
  if (card.nextReviewDate && /^\d{4}-\d{2}-\d{2}$/.test(card.nextReviewDate)) {
    const inferredLastReview = addDaysIso(card.nextReviewDate, -Math.max(1, Math.round(card.intervalDays || 1)));
    return Math.max(0, diffDays(inferredLastReview, todayStr));
  }
  if (card.dueToday) {
    return Math.max(1, card.intervalDays || 1);
  }
  return card.mastery === 'new' ? 1.5 : Math.max(0.5, (card.intervalDays || 1) * 0.45);
}

function roundedRecallPercentAtElapsed(stabilityDays: number, elapsedDays: number): number {
  const safeElapsed = Math.max(0, elapsedDays);
  const safeStability = Math.max(0.5, stabilityDays);
  const r = Math.exp(-safeElapsed / safeStability);
  return Math.max(0, Math.min(100, Math.round(r * 100)));
}

export function recallPercentAtElapsed(stabilityDays: number, elapsedDays: number): number {
  // Keep the existing today/near-term plot and scheduling inputs unchanged.
  return Math.max(1, roundedRecallPercentAtElapsed(stabilityDays, elapsedDays));
}

export function classifyRetentionRisk(retentionPercent: number): RetentionRiskLevel {
  if (retentionPercent < 65) return 'at_risk';
  if (retentionPercent < 82) return 'watch';
  return 'safe';
}

function findNextExamForSubject(exams: ExamItem[], subjectId: string, todayStr: string): ExamItem | undefined {
  const upcoming = exams
    .filter((e) => Boolean(e.date) && e.date >= todayStr)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (subjectId) {
    const exact = upcoming.find((e) => e.subjectId === subjectId);
    if (exact) return exact;
  }
  return upcoming[0];
}

export function analyzeSrsRetention(
  decks: FlashcardDeck[],
  flashcards: FlashcardItem[],
  exams: ExamItem[],
  subjects: Subject[],
  todayStr: string,
): {
  cards: CardRetentionPrediction[];
  decks: DeckRetentionSummary[];
  overallRetentionToday: number;
  overallRetentionAtExam: number;
  atRiskTotal: number;
} {
  const deckMap = new Map(decks.map((d) => [d.id, d]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));

  const cardPredictions: CardRetentionPrediction[] = flashcards.map((card) => {
    const deck = deckMap.get(card.deckId);
    const subjectId = deck?.subjectId ?? '';
    const subject = subjectMap.get(subjectId);
    const nextExam = findNextExamForSubject(exams, subjectId, todayStr);
    const daysUntilExam = nextExam ? Math.max(0, diffDays(todayStr, nextExam.date)) : undefined;
    const stabilityDays = computeCardStabilityDays(card);
    const elapsedToday = estimateDaysSinceReview(card, todayStr);
    const retentionToday = recallPercentAtElapsed(stabilityDays, elapsedToday);
    const horizonDays = daysUntilExam !== undefined ? Math.min(30, daysUntilExam) : 7;
    const retentionAtExam = recallPercentAtElapsed(stabilityDays, elapsedToday + horizonDays);
    return {
      card,
      deckTitle: deck?.title ?? 'General Review',
      subjectId,
      subjectCode: subject?.code ?? 'GEN',
      stabilityDays,
      retentionToday,
      retentionAtExam,
      nextExamTitle: nextExam?.title,
      nextExamDate: nextExam?.date,
      daysUntilExam,
      risk: classifyRetentionRisk(Math.min(retentionToday, retentionAtExam)),
    };
  });

  const deckSummaries: DeckRetentionSummary[] = decks.map((deck) => {
    const members = cardPredictions.filter((p) => p.card.deckId === deck.id);
    const subject = subjectMap.get(deck.subjectId);
    const nextExam = findNextExamForSubject(exams, deck.subjectId, todayStr);
    const daysUntilExam = nextExam ? Math.max(0, diffDays(todayStr, nextExam.date)) : undefined;
    const avgToday = members.length
      ? Math.round(members.reduce((sum, p) => sum + p.retentionToday, 0) / members.length)
      : 100;
    const avgExam = members.length
      ? Math.round(members.reduce((sum, p) => sum + p.retentionAtExam, 0) / members.length)
      : 100;
    const atRiskCount = members.filter((p) => p.risk === 'at_risk').length;
    const dueTodayCount = members.filter((p) => p.card.dueToday).length;
    const recommendedMinutes = Math.min(30, Math.max(15, Math.ceil((atRiskCount + dueTodayCount) * 2.5 / 5) * 5));

    return {
      deckId: deck.id,
      deckTitle: deck.title,
      subjectId: deck.subjectId,
      subjectCode: subject?.code ?? 'GEN',
      totalCards: members.length,
      dueTodayCount,
      atRiskCount,
      avgRetentionToday: avgToday,
      avgRetentionAtExam: avgExam,
      nextExamTitle: nextExam?.title,
      nextExamDate: nextExam?.date,
      daysUntilExam,
      risk: members.length ? classifyRetentionRisk(Math.min(avgToday, avgExam)) : 'safe',
      recommendedMinutes,
    };
  });

  deckSummaries.sort((a, b) => a.avgRetentionAtExam - b.avgRetentionAtExam || b.atRiskCount - a.atRiskCount);
  cardPredictions.sort((a, b) => a.retentionAtExam - b.retentionAtExam || a.retentionToday - b.retentionToday);

  const overallRetentionToday = cardPredictions.length
    ? Math.round(cardPredictions.reduce((sum, c) => sum + c.retentionToday, 0) / cardPredictions.length)
    : 100;
  const overallRetentionAtExam = cardPredictions.length
    ? Math.round(cardPredictions.reduce((sum, c) => sum + c.retentionAtExam, 0) / cardPredictions.length)
    : 100;
  const atRiskTotal = cardPredictions.filter((c) => c.risk === 'at_risk').length;

  return {
    cards: cardPredictions,
    decks: deckSummaries,
    overallRetentionToday,
    overallRetentionAtExam,
    atRiskTotal,
  };
}

type ReadinessExam = { title:string; date:string; daysUntilExam:number };

function exactCivilDay(value:string): number | undefined {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/u.test(value)) return;
  const parsed = new Date(value+'T00:00:00Z');
  const time = parsed.getTime();
  if (Number.isFinite(time) && parsed.toISOString().slice(0,10) === value) return time / 86_400_000;
}

function uniqueRowsById<T extends {id:string}>(rows:readonly T[]): Map<string,T|null> {
  const map = new Map<string,T|null>();
  for (const row of rows) if (row.id) map.set(row.id,map.has(row.id) ? null : row);
  return map;
}

/** Read-only forecast UI data. Do not feed this into the existing micro-review
 * proposal policy: that policy retains its current risk/horizon/slot inputs. */
export function analyzeSrsExamReadiness(
  decks:readonly FlashcardDeck[], flashcards:readonly FlashcardItem[],
  exams:readonly ExamItem[], subjects:readonly Subject[], todayStr:string,
  allDecks:readonly FlashcardDeck[] = decks,
) {
  // Scope decides what rows the UI shows, never what deck ID is unique.
  // Resolve from the same global deck rows even after filtering by subject.
  const uniqueDeck = uniqueRowsById(allDecks);
  const scopedDeckRows = new Set(decks);
  const uniqueSubject = uniqueRowsById(subjects);
  const isActiveSubject = (id:string) => {
    const subject = uniqueSubject.get(id);
    return Boolean(subject && !subject.archived);
  };
  const today = exactCivilDay(todayStr);
  const futureExams = new Map<string,ReadinessExam>();
  if (today !== undefined) for (const exam of exams) {
    const day = exactCivilDay(exam.date);
    if (!exam.title.trim() || !isActiveSubject(exam.subjectId) || day === undefined || day < today) continue;
    const prior = futureExams.get(exam.subjectId);
    // Equivalent same-day exams share one horizon, with stable source order.
    if (!prior || exam.date < prior.date) futureExams.set(exam.subjectId,{
      title:exam.title,date:exam.date,daysUntilExam:day-today,
    });
  }

  const grouped = new Map<string,{ today:number; exam:number; seven:number; count:number; due:number; atRisk:number }>();
  let todaySum = 0, examSum = 0, eligibleCards = 0, atRisk7Day = 0;
  const cards = flashcards.map(card => {
    const owner = uniqueDeck.get(card.deckId);
    const deck = owner && scopedDeckRows.has(owner) ? owner : undefined;
    const nextExam = deck ? futureExams.get(deck.subjectId) : undefined;
    const stabilityDays = computeCardStabilityDays(card);
    const elapsedToday = estimateDaysSinceReview(card,todayStr);
    const retentionToday = recallPercentAtElapsed(stabilityDays,elapsedToday);
    const retentionAfter7Days = recallPercentAtElapsed(stabilityDays,elapsedToday+7);
    const retentionAtExam = nextExam
      ? roundedRecallPercentAtElapsed(stabilityDays,elapsedToday+nextExam.daysUntilExam) : null;
    const risk7Day = classifyRetentionRisk(retentionAfter7Days);
    const atRisk = risk7Day === 'at_risk' ? 1 : 0;
    const bucket = grouped.get(card.deckId) ?? { today:0,exam:0,seven:0,count:0,due:0,atRisk:0 };
    bucket.today += retentionToday;
    bucket.seven += retentionAfter7Days;
    bucket.exam += retentionAtExam ?? 0;
    bucket.count++;
    bucket.due += card.dueToday ? 1 : 0;
    bucket.atRisk += atRisk;
    grouped.set(card.deckId,bucket);
    todaySum += retentionToday;
    if (retentionAtExam !== null) { examSum += retentionAtExam; eligibleCards++; }
    atRisk7Day += atRisk;
    return {
      card,deckTitle:deck?.title ?? 'General Review',
      subjectCode:deck ? uniqueSubject.get(deck.subjectId)?.code ?? 'GEN' : 'GEN',
      stabilityDays,retentionToday,retentionAfter7Days,retentionAtExam,risk7Day,
    };
  }).sort((a,b) => a.retentionAfter7Days-b.retentionAfter7Days || a.retentionToday-b.retentionToday);

  const deckRows = decks.map(deck => {
    const group = grouped.get(deck.id);
    const activeSubject = isActiveSubject(deck.subjectId);
    const nextExam = uniqueDeck.get(deck.id) === deck ? futureExams.get(deck.subjectId) : undefined;
    const avg7Day = group ? Math.round(group.seven/group.count) : 100;
    return {
      deckId:deck.id,deckTitle:deck.title,subjectCode:uniqueSubject.get(deck.subjectId)?.code ?? 'GEN',
      activeSubject,nextExam,totalCards:group?.count ?? 0,dueTodayCount:group?.due ?? 0,atRisk7Day:group?.atRisk ?? 0,
      avg7Day, risk7Day:classifyRetentionRisk(avg7Day),
      avgRetentionToday:group ? Math.round(group.today/group.count) : 100,
      avgRetentionAtExam:group && nextExam ? Math.round(group.exam/group.count) : null,
    };
  }).sort((a,b) => a.avg7Day-b.avg7Day || b.atRisk7Day-a.atRisk7Day);

  return {
    cards,decks:deckRows,atRisk7Day,
    overallRetentionToday:cards.length ? Math.round(todaySum/cards.length) : 100,
    overallRetentionAtExam:eligibleCards ? Math.round(examSum/eligibleCards) : null,
    examCoverage:{eligibleCards,totalCards:cards.length},
  };
}

export function buildForgettingCurveSeries(
  flashcards: FlashcardItem[],
  exams: ExamItem[],
  todayStr: string,
  daysAhead = 14,
): ForgettingCurvePoint[] {
  const baseStats = flashcards.map((card) => ({
    stability: computeCardStabilityDays(card),
    elapsedToday: estimateDaysSinceReview(card, todayStr),
  }));

  const points: ForgettingCurvePoint[] = [];
  for (let offset = 0; offset <= daysAhead; offset++) {
    const date = addDaysIso(todayStr, offset);
    const label = offset === 0 ? 'Today' : offset === 1 ? '+1d' : `+${offset}d`;
    let totalR = 0;
    let atRisk = 0;
    for (const st of baseStats) {
      const r = recallPercentAtElapsed(st.stability, st.elapsedToday + offset);
      totalR += r;
      if (r < 65) atRisk++;
    }
    const examTitles = exams.filter((e) => e.date === date).map((e) => e.title);
    points.push({
      date,
      dayLabel: label,
      avgRetention: baseStats.length ? Math.round(totalR / baseStats.length) : 100,
      atRiskCount: atRisk,
      examTitles,
    });
  }
  return points;
}

export function planMicroReviewSessions(
  deckSummaries: DeckRetentionSummary[],
  sessions: StudySession[],
  todayStr: string,
  currentHour = 9,
  maxBlocks = 4,
): ProposedMicroReview[] {
  const candidates = deckSummaries
    .filter((d) => d.totalCards > 0 && (d.atRiskCount > 0 || d.dueTodayCount > 0 || d.avgRetentionAtExam < 82))
    .slice(0, maxBlocks);

  if (candidates.length === 0) return [];

  const proposals: ProposedMicroReview[] = [];
  const simulatedSessions = [...sessions];

  for (let i = 0; i < candidates.length; i++) {
    const deck = candidates[i];
    const durationHours = Math.round((deck.recommendedMinutes / 60) * 4) / 4 || 0.25; // 15-30 min in 15m increments
    let chosenDate = '';
    let chosenStart = 0;

    for (let dayOffset = 0; dayOffset < 5; dayOffset++) {
      const day = addDaysIso(todayStr, dayOffset);
      if (deck.nextExamDate && day > deck.nextExamDate) break;
      const earliest = Math.max(0, Math.ceil(currentHour * 4) / 4);
      const minHour = Math.min(dayOffset === 0 ? 24 : 24 - durationHours, earliest);
      const openSlots = findOpenSlotsForDay(simulatedSessions, day, minHour, 24, durationHours);
      const fit = openSlots.find((slot) => slot.endHour - slot.startHour >= durationHours);
      if (fit) {
        chosenDate = day;
        chosenStart = fit.startHour;
        break;
      }
    }

    if (!chosenDate) continue;

    const title = `Micro-Review: ${deck.deckTitle}`;
    const reason = deck.nextExamTitle
      ? `${deck.avgRetentionAtExam}% projected recall before ${deck.nextExamTitle} (${deck.atRiskCount} at-risk)`
      : `${deck.dueTodayCount} due · ${deck.atRiskCount} at-risk cards`;

    proposals.push({
      id: `micro-${deck.deckId}-${chosenDate}-${chosenStart}`,
      deckId: deck.deckId,
      deckTitle: deck.deckTitle,
      subjectId: deck.subjectId,
      title,
      date: chosenDate,
      startHour: chosenStart,
      durationHours,
      atRiskCards: deck.atRiskCount,
      predictedRetention: deck.avgRetentionAtExam,
      reason,
    });

    simulatedSessions.push({
      id: `sim-${i}`,
      title,
      subjectId: deck.subjectId,
      date: chosenDate,
      dayIndex: (new Date(`${chosenDate}T00:00:00Z`).getUTCDay() + 6) % 7,
      startHour: chosenStart,
      durationHours,
      status: 'upcoming',
      blockType: 'study',
    });
  }

  return proposals;
}

/** Compatibility facade for callers expecting the legacy array shape. */
export function parseAnkiTsvCsv(raw: string) {
  return parseFlashcardText(raw).cards;
}

export function exportDeckToAnkiTsv(cards: FlashcardItem[]): string {
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();
  const header = '#separator:tab\n#html:false';
  const rows = cards.map((card) =>
    [clean(card.front), clean(card.back), card.hint ? clean(card.hint) : ''].filter((_, idx) => idx < 2 || card.hint).join('\t'),
  );
  return `${header}\n${rows.join('\n')}\n`;
}
