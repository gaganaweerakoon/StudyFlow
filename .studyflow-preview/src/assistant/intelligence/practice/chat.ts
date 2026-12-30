import { canonicalJson } from '../../../domain/canonicalJson';
import { printedRequest, uncertainty } from '../evidence/passages';
import { type createTutor, type TutorHost } from './adapt';

type Tutor = ReturnType<typeof createTutor>;
const hold = (text: string) => ({ kind: 'hold', text } as const);

function quote(host: TutorHost) {
  const turn = host.turn.context();
  const target = printedRequest(turn.prompt);
  if (!host.turn.allowed.notes || !turn.selection.documents.length) return hold('Select an authorized passage first.');
  const page = host.read();
  if (!page || page.ref.origin !== 'pin' || (target && page.ref.printedLabel !== target.label) ||
      turn.selection.documents.filter(ref => canonicalJson(ref) === canonicalJson(page.ref)).length !== 1 ||
      page.ref.end - page.ref.start !== new TextEncoder().encode(page.text).length)
    return hold('Pin the exact requested page and check its printed label.');
  const gap = uncertainty(page.text);
  if (gap) return hold(gap);
  if (page.text.length > 3000) return hold('Select a shorter supporting passage.');
  const snapshot = canonicalJson(page);
  if (canonicalJson(host.read() ?? null) !== snapshot) return hold('Reopen the selected passage.');
  host.turn.check();
  return { kind: 'quote', ref: page.ref, text: page.text } as const;
}

// Bind the count to its noun. Page labels, coefficients and durations do not
// authorize additional cards. Ambiguous requests need a new, exact quantity.
const cardNoun = /\b(?:flash\s*)?cards?\b|(?:ෆ්ලෑෂ්)?කාඩ්(?:පත්)?/giu;
function cardCount(text: string) {
  const nouns = [...text.matchAll(cardNoun)];
  if (!nouns.length) return;
  if (nouns.length !== 1) return 0;
  const [noun] = nouns;
  const before = text.slice(0, noun.index);
  const after = text.slice(noun.index + noun[0].length);
  const prefix = /(?:^|\s)(1|one|2|two)\s+$/iu.exec(before);
  const suffix = /^\s+(ekak\b|dekak\b|එකක්|දෙකක්)/iu.exec(after);
  if (prefix && suffix || /\b(?:page|p\.?|or|to)\s+(?:1|one|2|two)\s+$/iu.test(before)) return 0;
  const count = prefix?.[1] ?? suffix?.[1];
  if (!count) return 0;
  return /^(?:1|one|ekak|එකක්)$/iu.test(count) ? 1 : 2;
}

// Accept a single duration, optionally with a minute remainder. Never take
// just the last part of a range or drop an unsupported unit.
function duration(text: string) {
  const units = /(?<![a-z])(?:hours?|hrs?|h|min(?:ute)?s?|m|seconds?|secs?|days?)\b|විනාඩි|පැය/giu;
  const parts = [...text.matchAll(units)];
  if (!parts.length) return;
  if (parts.length > 2) return null;
  let total = 0, previousEnd = 0;
  for (const [i, part] of parts.entries()) {
    const hours = /^(?:h|පැය)/iu.test(part[0]);
    const minutes = /^(?:m|විනාඩි)/iu.test(part[0]);
    if (!hours && !minutes) return null;
    if (parts.length === 2 && (i === 0 ? !hours : !minutes)) return null;
    const lead = text.slice(previousEnd, part.index);
    const quantity = /(?:^|\s)(\d{1,3})[ -]*$/u.exec(lead);
    if (!quantity) return null;
    const prefix = lead.slice(0, quantity.index).trim();
    if (i === 1 ? !/^(?:and)?$/iu.test(prefix) : /(?:\b(?:or|to|between)|\d|[−–+/-])$/iu.test(prefix))
      return null;
    const value = Number(quantity[1]);
    if (i === 1 && value >= 60) return null;
    total += hours ? value * 60 : value;
    previousEnd = part.index + part[0].length;
  }
  if (total < 1 || total > 120) return null;
  return total;
}

// Only the current controller prompt selects a mode. No text-to-grade or
// text-to-approval conversion. A numeric submission is a separate trusted input.
export function tutorReply(tutor: Tutor, host: TutorHost) {
  try {
    const turn = host.turn.context();
    const text = turn.prompt.trim();
    if (!text || text.length > 2000) return;
    const ask = (request: Parameters<Tutor['read']>[1]) => tutor.read(host, request);
    const practiceIntent = /cards?\b|කාඩ්|practice|review|පුහුණු|අභ්‍යාස|padam/iu.test(text);
    if (/^(?:cancel|discard|අවලංගු)[.!]?$/iu.test(text) ||
        (practiceIntent && /\b(?:cancel|stop|never|do not|don['’]t|discard|no|epa|nawathanna)\b|එපා|අවලංගු/iu.test(text))) {
      tutor.cancelDrafts();
      return hold('No new draft. Pending practice drafts cancelled.');
    }
    const target = printedRequest(text);
    const pageQuery = target || /\b(?:this|selected|pinned) (?:page|passage|source)\b/iu.test(text);
    if (/\b(?:quote|source[- ]only|according to)\b|උපුට|මූලාශ්‍ර/iu.test(text) ||
        (pageQuery && /^(?:please )?(?:read|what (?:does|is|are)|show (?!.*(?:solution|worked|answer|hint)))/iu.test(text)))
      return quote(host);
    if (target && !turn.selection.documents.some(ref => ref.origin === 'pin' && ref.printedLabel === target.label))
      return hold('Pin the exact requested page and check its printed label.');
    if (/essay|රචනා|rachana/iu.test(text)) return ask({ kind: 'essay' });
    if (/challenge|disput|contest|wrong key|key (?:is )?wrong|recheck (?:the |my )?(?:key|mark)|marking error|විරෝධ|එකඟ නැ|පිළිතුර වැර|lakunu.*waradi|ekanga n|key.*waradi/iu.test(text)) {
      tutor.challenge(host);
      return { kind: 'challenge', text: 'Grading paused here. Open a saved attempt in Study Tools to review a challenge.' } as const;
    }
    if (/another (?:one|problem|example|question)|fresh (?:one|problem|question)|try.*(?:alone|again|independent)|without (?:help|hints)|තනියම|තවත් (?:ගැටලු|ප්‍රශ්න)|තව එක|thaniyama|tawa ek|thawa ek|wena (?:prashna|ganak)/iu.test(text))
      return ask({ kind: 'fresh' });
    if (/\bhints?\b|clue|nudge|guide me|next step|without (?:the )?answer|ඉඟි|ඉඟිය|ඊළඟ පියවර|උත්තරය නොදී|ingiya|udawwak|uththar.*(?:epa|noki)/iu.test(text))
      return ask({ kind: 'hint' });
    const count = cardCount(text);
    if (count === 0) return hold('Choose one or two source cards.');
    if (practiceIntent) {
      const minutes = duration(text);
      if (minutes === null) return hold('Choose one review duration from 1 to 120 whole minutes.');
      if (count) return ask({ kind: 'cards', count, minutes });
      if (minutes) return ask({ kind: 'time', minutes });
    }
    if (/weak (?:point|topic)|should I (?:review|retry)|practice history|දුර්වල|ayeth balanna ona/iu.test(text))
      return ask({ kind: 'coach' });
    if (/worked (?:answer|example|solution)|full (?:answer|solution)|show (?:the )?solution|විසඳුම|සම්පූර්ණ පිළිතුර|sampurna|full answer/iu.test(text))
      return ask({ kind: 'worked' });
    // A single value on a pinned page is ambiguous. Never use it as a
    // submission, or grade an earlier structured submission in its place.
    if (turn.selection.documents.some(ref => ref.origin === 'pin')) {
      if (/^ප්‍රතික්‍රියා ශීඝ්‍රතාව(?:ය)?\s+\d+(?:\.\d+)?\s*ද\s*\??$/u.test(text))
        return hold('ප්‍රතික්‍රියා ශීඝ්‍රතාව පරීක්ෂා කිරීමට Study Tools තුළ ශීඝ්‍රතා දෙකේම අගයන් සහ ඒකක තහවුරු කරන්න.');
      if (/^rate eka\s+\d+(?:\.\d+)?\s+ne(?:da|dha)\s*\??$/iu.test(text))
        return hold('Disappearance rate ekada, reaction rate ekada? Study Tools eke values dekama units ekka confirm karanna.');
      if (/^is \d+(?:\.\d+)? the (?:reaction )?rate\s*\??$/iu.test(text))
        return hold('Confirm the disappearance rate and the reaction rate with their units in Study Tools before grading.');
    }
    if (/mmol|mol\s*\/\s*L|check (?:my|both|these) (?:rates?|answers?|steps?|calculations?|results?)\b|rate.*(?:right|correct|neda)|හරිද|පරීක්ෂා|harida|check kar/iu.test(text)) {
      if (!host.submission) return hold('Confirm both rate values, signs and units in Study Tools before grading.');
      return ask({ kind: 'check' });
    }
    if (turn.mode === 'source' && (target || /selected (?:page|passage)|තෝරපු|pituwe|pothe|page eke/iu.test(text)))
      return quote(host);
  } catch {
    tutor.clear();
    return hold('Reopen the current selection.');
  }
}
