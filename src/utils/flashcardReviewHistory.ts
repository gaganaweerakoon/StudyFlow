import type { FlashcardItem } from '../types/studyflow';
import { localDay } from '../assistant/workspaceContext';
import { scheduleFlashcardReview, type ReviewRating } from './studyLogic';

export interface FlashcardReviewData {
  cards: FlashcardItem[];
  history: Record<string, number>;
}

export function applyExactFlashcardReview(
  current: FlashcardReviewData,
  displayed: FlashcardItem,
  rating: ReviewRating,
  now: Date,
  recordHistory: boolean,
): FlashcardReviewData | undefined {
  if (rating !== 'again' && rating !== 'hard' && rating !== 'good' && rating !== 'easy') return;
  if (!Number.isFinite(now.getTime())) return;
  const exact = current.cards.filter(card => card.id === displayed.id);
  const card = exact[0];
  // dueToday is a display projection which may be recalculated at midnight.
  if (!displayed.id || exact.length !== 1 || card.deckId !== displayed.deckId ||
      card.front !== displayed.front || card.back !== displayed.back || card.hint !== displayed.hint ||
      card.intervalDays !== displayed.intervalDays || card.easeFactor !== displayed.easeFactor ||
      card.mastery !== displayed.mastery || card.lastReviewedAt !== displayed.lastReviewedAt ||
      card.nextReviewDate !== displayed.nextReviewDate || card.reviewCount !== displayed.reviewCount ||
      card.lapses !== displayed.lapses) return;

  const next = scheduleFlashcardReview(card, rating);
  const date = new Date(now.getTime());
  date.setDate(date.getDate() + (rating === 'again' ? 0 : next.intervalDays));
  const today = localDay(now);
  const updated = {
    ...card,
    ...next,
    dueToday: rating === 'again',
    nextReviewDate: localDay(date),
    lastReviewedAt: now.toISOString(),
    reviewCount: (card.reviewCount ?? 0) + 1,
    lapses: (card.lapses ?? 0) + (rating === 'again' ? 1 : 0),
  };
  return {
    cards: current.cards.map(row => row === card ? updated : row),
    history: recordHistory ? { ...current.history, [today]: (current.history[today] ?? 0) + 1 } : current.history,
  };
}
