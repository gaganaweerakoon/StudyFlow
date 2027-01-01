import { validDay } from './intervals';

export const endHint = 'Include at least one repeat. Leave the end date blank to repeat indefinitely.';

export function validSeriesEnd(start: string, days: readonly number[], end: string) {
  if (!end) return true;
  if (!validDay(end) || !days.length) return false;
  if (!start) return true; // Some imported rules have no lower bound.
  if (!validDay(start) || end < start) return false;
  const first = (new Date(start).getUTCDay()+6)%7;
  const span = (Date.parse(end)-Date.parse(start))/86400000;
  return days.some(day => (day-first+7)%7 <= span);
}

const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const month = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const day = '(?:[0-9]{1,2})(?:st|nd|rd|th)?';
const named = new RegExp('^(?:('+month+') +('+day+')|('+day+') +('+month+'))(?:,? +([0-9]{4}))?\\b','i');

// Extract only calendar boundaries. “Until 6 pm” describes the daily time slot.
export function readSeriesEnd(text: string, reference: string) {
  const clear = /\b(?:no end date|without an end date|indefinitely|(?:remove|clear) (?:the )?end date)\b/i;
  if (clear.test(text)) return { body:text.replace(clear,' '), end:'', specified:true };
  const marker = /\b(?:until|through|till|ending(?: on)?|end date(?: of)?(?: is)?(?: to)?|ends?(?: on)?|stop repeating(?: on)?|up to)\b\s*:?\s*/gi;
  for (const found of text.matchAll(marker)) {
    const tail = text.slice(found.index! + found[0].length);
    const iso = tail.match(/^\d{4}-\d{2}-\d{2}\b/);
    const date = tail.match(named);
    let end = iso?.[0] || '';
    let length = iso?.[0].length ?? 0;
    if (date) {
      const number = parseInt(date[2] || date[3],10);
      const m = months.indexOf((date[1] || date[4]).slice(0,3).toLowerCase())+1;
      const mmdd = '-'+String(m).padStart(2,'0')+'-'+String(number).padStart(2,'0');
      const year = Number(reference.slice(0,4));
      end = (date[5] || String(year + (String(year)+mmdd < reference ? 1 : 0))) + mmdd;
      length = date[0].length;
    }
    if (!length && /^\d{1,2}(?::\d{2}|\s*[ap]m)\b/i.test(tail)) continue;
    if (!length && /^end\s*(?:date\s*)?$/i.test(found[0]) && tail) continue;
    return {body:text.slice(0,found.index)+' '+tail.slice(length),end:validDay(end)?end:'',specified:true,invalid:!validDay(end)};
  }
  return {body:text,end:'',specified:false};
}

// Normalize the start separately so a time range and a repeat limit can coexist.
export function normalizePlannerDate(text:string, reference:string) {
  const date = new RegExp('\\b(?:'+month+' +'+day+'|'+day+' +'+month+')(?:,? +[0-9]{4})?\\b','i');
  return text.replace(date, value => readSeriesEnd('until '+value,reference).end || value);
}
