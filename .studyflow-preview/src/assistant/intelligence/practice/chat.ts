import { canonicalJson } from '../../../domain/canonicalJson';
import { printedRequest, uncertainty } from '../evidence/passages';
import { type createTutor, type TutorHost } from './adapt';

type Tutor = ReturnType<typeof createTutor>;
const hold = (text: string) => ({ kind: 'hold', text } as const);

// Only the current controller prompt selects a mode. No text-to-grade or
// text-to-approval conversion. A numeric submission is a separate trusted input.
export function tutorReply(tutor: Tutor, host: TutorHost) {
  try {
    const turn = host.turn.context();
    const text = turn.prompt.trim();
    if (!text || text.length > 2000) return;
    const ask = (request: Parameters<Tutor['read']>[1]) => tutor.read(host, request);
    if (/essay|රචනා|rachana/iu.test(text)) return ask({ kind: 'essay' });
    if (/challenge|disput|contest|wrong key|key (?:is )?wrong|recheck (?:the |my )?(?:key|mark)|marking error|විරෝධ|එකඟ නැ|පිළිතුර වැර|lakunu.*waradi|ekanga n|key.*waradi/iu.test(text)) {
      tutor.challenge(host);
      return { kind: 'challenge', text: 'Mark on hold. Review the selected attempt in Study Tools to challenge its key. Your original answer is retained.' } as const;
    }
    if (/another (?:one|problem|example|question)|fresh (?:one|problem|question)|try.*(?:alone|again|independent)|without (?:help|hints)|තනියම|තවත් (?:ගැටලු|ප්‍රශ්න)|තව එක|thaniyama|tawa ek|thawa ek|wena (?:prashna|ganak)/iu.test(text))
      return ask({ kind: 'fresh' });
    if (/\bhints?\b|clue|nudge|guide me|next step|without (?:the )?answer|ඉඟි|ඉඟිය|ඊළඟ පියවර|උත්තරය නොදී|ingiya|udawwak|uththar.*(?:epa|noki)/iu.test(text))
      return ask({ kind: 'hint' });
    const minutes = /(?:^|\s)(\d{1,3})[\s-]*(?:min(?:ute)?s?\b|විනාඩි)/iu.exec(text);
    if (/flash\s*cards?|\bcards?\b|කාඩ්|කාඩ්පත්|cards? (?:dek|had)/iu.test(text)) {
      const count = /\b(?:2|two)\b|දෙක|dekak/iu.test(text) ? 2 : /\b(?:1|one)\b|එකක්|ekak/iu.test(text) ? 1 : 0;
      if (!count || /\b(?:[3-9]|\d{2,})\s*(?:flash\s*)?cards?/iu.test(text))
        return hold('Choose one or two source cards.');
      return ask({ kind: 'cards', count, minutes: minutes ? Number(minutes[1]) : undefined });
    }
    if (minutes && /practice|review|පුහුණු|අභ්‍යාස|padam/iu.test(text))
      return ask({ kind: 'time', minutes: Number(minutes[1]) });
    if (/weak (?:point|topic)|should I (?:review|retry)|practice history|දුර්වල|ayeth balanna ona/iu.test(text))
      return ask({ kind: 'coach' });
    if (/worked (?:answer|example|solution)|full (?:answer|solution)|show (?:the )?solution|විසඳුම|සම්පූර්ණ පිළිතුර|sampurna|full answer/iu.test(text))
      return ask({ kind: 'worked' });
    if (/mmol|mol\s*\/\s*L|check (?:my|both|these)|rate.*(?:right|correct|neda)|හරිද|පරීක්ෂා|harida|check kar/iu.test(text)) {
      if (!host.submission) return hold('Confirm both rate values, signs and units in Study Tools before grading.');
      return ask({ kind: 'check' });
    }
    const target = printedRequest(text);
    if (turn.mode !== 'source' || !(target || /quote|source only|according to|selected (?:page|passage)|උපුට|තෝරපු|මූලාශ්‍ර|pituwe|pothe|page eke/iu.test(text))) return;
    if (!host.turn.allowed.notes || !turn.selection.documents.length) return hold('Select an authorized passage first.');
    const page = host.read();
    if (!page || page.ref.origin !== 'pin' || (target && page.ref.printedLabel !== target.label) ||
        turn.selection.documents.filter(ref => canonicalJson(ref) === canonicalJson(page.ref)).length !== 1 ||
        page.ref.end - page.ref.start !== new TextEncoder().encode(page.text).length)
      return hold('Pin the exact requested page and check its printed label.');
    const gap = uncertainty(page.text);
    if (gap) return hold(gap);
    if (page.text.length > 3000) return hold('Select a shorter supporting passage.');
    if (canonicalJson(host.read() ?? null) !== canonicalJson(page)) return hold('Reopen the selected passage.');
    host.turn.check();
    return { kind: 'quote', ref: page.ref, text: page.text } as const;
  } catch {
    tutor.clear();
    return hold('Reopen the current selection.');
  }
}
