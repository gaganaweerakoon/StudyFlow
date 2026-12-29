import type { startTurn } from '../intelligence/controller/index.ts';
import { snapshot, boundary, type Calendar } from './calendar.ts';
import { compare } from './schedule.ts';
import { project } from './projection.ts';

type Turn = ReturnType<typeof startTurn>;
function route(prompt: string) {
  const q = prompt.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  if (q.length > 800 || /^(?:cancel|never mind|stop$|අවලංගු)/u.test(q)) return;
  if (
    /practi[cs]e|review|revision|revising|quiz|exercises?|පුහුණු|පුහුණුව|අභ්‍යාස|ප්‍රශ්න/u.test(q) &&
    /\b(no|off|omit|except|skip|stop|without|pause|exclude|don't|n[aæe]th[ui]wa|nathiwa|epa|nathuva|natuwa|nathuwa|nethuwa|nethiva|nathiva|nathi|ain|nawathanna|nawaththanna)\b|නැතුව|නැතිව|එපා|ඉවත්|අයින්|නොකර|නොදා|නවත්ත|රහිත|අත්හිට/u.test(
      q,
    )
  )
    return 'pause';
  if (
    /\blive|සජීවී|සජීවි|සජිවි|සජිවී/u.test(q) &&
    /return|again|join|back|when|resume|catch|attend|start|date|go to|can i|puluwan|yanna|yanne|patanganna|පුළුවන්|හැකි|දිනය|ආයෙ|ay[eai]|aaye|kawad|kavad|කවදා|ආප|නැවත|යන්න/u.test(
      q,
    )
  )
    return 'return';
  if (
    /class days?|class-day|days? (?:with|i have) (?:a )?class|(?:class|panthi|panthiya).*?(?:limit|how many|dawas|davas|keeya|kiya|keey|maximum|cap)|(?:how many|max|limit|cap).*class|පන්ති.*(?:කී|දවස|දින|සීමා|උපරිම)|පන්තියක්.*(?:දා|දවස|දින)|(?:සීමාව|උපරිම).*පන්ති/u.test(
      q,
    )
  )
    return 'limits';
  if (
    /expir|exp[iy]r|expires?|runs? out|access (?:end|close|run)|lose access|last day|cutoff|cut-off|කල් *ඉකුත්|කාලය අවසන්|වලංගු|කල් පනි|කල් පැන|ඉවර|අවසන් වේලා|kal ?ikuth|kal ?pan|iwara|deadline|අවසන් දින/u.test(
      q,
    ) &&
    /record|replay|lesson|පටිගත|පටිගැන්|පාඩම|රෙකෝඩ|වීඩියෝ|video|class/u.test(q)
  )
    return 'expiry';
  if (
    /missed (?:my |a |the )?(?:class|lesson|record|session|study|block|lecture|meeting)|catch[ -]?up|reschedul|re-?plan|backlog|fell behind|late start|started late|phone edit|miss (?:un|wu|una|unaama|wela|wuna)|maga ?(?:ar|ha)|ම[ඟග] *හැර|අතපසු|මගහැර|නැවත සැලසුම්|මඟහැර|පරක්කු/u.test(
      q,
    )
  )
    return 'repair';
  if (/study (?:plan|schedule)|schedule my recordings|timetable|කාලසටහන|පාඩම් සැලසුම|padam plan/u.test(q))
    return 'schedule';
}
const fmt = (n: number) => [Math.floor(n / 60), n % 60].map((t) => String(t).padStart(2, '0')).join(':');
const denied = { kind: 'denied' } as const;
// The chat host supplies an already filtered calendar for this exact turn.
// No general workspace or source text is searched here.
export function readPlanner(
  turn: Turn,
  read: () => Calendar | undefined,
  display?: (kind: 'task' | 'subject', id: string) => string | undefined,
) {
  try {
    const { prompt, language, selection, scope } = turn.context();
    const intent = route(prompt);
    if (!intent) return { kind: 'unhandled' } as const;
    if (!turn.allowed.study || scope.retention !== 'normal') return denied;
    const say = (en: string, si: string, singlish: string) =>
      language === 'si' ? si : language === 'singlish' ? singlish : en;
    const clarify = (message: string) => ({ kind: 'clarify', message }) as const;
    const x = read();
    turn.check();
    if (!x)
      return clarify(
        say(
          'Which tasks and available times should I use?',
          'යොදා ගන්න කාර්යයන් සහ නිදහස් වේලාවන් මොනවාද?',
          'Monawa da tasks saha free welawal?',
        ),
      );
    if (x.revision !== scope.workspaceRevision || (!turn.allowed.history && x.verifiedSubjects?.length))
      return denied;
    const selected = (w: { subject: string; id: string }) =>
      selection.live.some(
        (r) =>
          r.revision === x.revision &&
          r.profile === scope.profile &&
          r.subject === w.subject &&
          (r.id === w.subject || r.id === w.id),
      );
    if (!x.work.every(selected) || (x.previous && !x.previous.every(selected))) return denied;
    if (!turn.allowed.memory && x.protectedHours?.length) return denied;
    snapshot(x);
    turn.check();
    const { classDay, otherDay, subjects } = x.caps;
    if (intent === 'limits') {
      const message = say(
        'Recording limits are ' +
          classDay +
          ' on class days and ' +
          otherDay +
          ' otherwise. Up to ' +
          subjects +
          ' subjects per day including fixed classes.',
        'පන්ති දිනවල පටිගත කිරීම් ' +
          classDay +
          'යි. අනෙක් දිනවල ' +
          otherDay +
          'යි. ස්ථිර පන්ති ඇතුළුව දිනකට විෂයයන් ' +
          subjects +
          'යි.',
        'Class dawasata recordings ' +
          classDay +
          'i. Anith dawasata ' +
          otherDay +
          'i. Fixed classes ekka subjects ' +
          subjects +
          'i.',
      );
      return { kind: 'plan', intent, message } as const;
    }
    if (!x.work.length)
      return clarify(
        say(
          'Which unfinished tasks should I include?',
          'ඇතුළත් කළ යුතු ඉතිරි කාර්යයන් මොනවාද?',
          'Ithuru tasks monawada?',
        ),
      );
    // Only look up names after checking the active rows. A replay ID is
    // learner input, not authority to look up an unrelated workspace task.
    const subjectIds = [...new Set(x.work.map((w) => w.subject))];
    function label(kind: 'task' | 'subject', id: string, index: number) {
      if (!display) return id;
      turn.check();
      const title = display(kind, id)?.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim().slice(0, 120);
      turn.check();
      const fallback = kind === 'task' ? say('Task', 'කාර්යය', 'Task') : say('Subject', 'විෂය', 'Subject');
      return title || fallback + ' ' + (index + 1);
    }
    const subjectLabel = (id: string) => label('subject', id, subjectIds.indexOf(id));
    const taskLabel = (id: string) => {
      if (!display) return id;
      const index = x.work.findIndex((w) => w.id === id);
      if (index < 0) throw Error('Unknown task.');
      const name = label('task', id, index);
      return subjectIds.length > 1 ? name + ' · ' + subjectLabel(x.work[index].subject) : name;
    };
    if (intent === 'expiry') {
      const due = x.work
        .filter((w) => w.kind === 'recording' && w.deadline)
        .sort((a, b) => boundary(a.deadline!, true) - boundary(b.deadline!, true) || a.id.localeCompare(b.id))
        .map((w) => taskLabel(w.id) + ' · ' + w.deadline);
      turn.check();
      if (!due.length)
        return clarify(
          say(
            'When does access to the recording end?',
            'පටිගත කිරීමේ කාලය අවසන් වන්නේ කවදාද?',
            'Recording access iwara wenne kawadada?',
          ),
        );
      return {
        kind: 'plan',
        intent,
        message:
          say('Recorded cutoffs', 'සටහන් කළ අවසන් වේලාවන්', 'Satahan kala deadlines') +
          ' · ' +
          x.zone +
          '\n' +
          due.join('\n'),
      } as const;
    }
    if (!x.windows.length)
      return clarify(
        say(
          'When are you free to study?',
          'පාඩම් කිරීමට නිදහස් වේලාවන් මොනවාද?',
          'Padam karanna free welawal monawada?',
        ),
      );
    const calendar = intent === 'pause' ? { ...x, noPractice: true } : x;
    const projection =
      intent === 'return'
        ? project(calendar, [
            ...new Set(calendar.work.filter((w) => w.kind === 'recording').map((w) => w.subject)),
          ])
        : undefined;
    if (projection?.appended.some((w) => !selected(w))) return denied;
    if (projection && !Object.keys(projection.returns).length)
      return clarify(
        say('Which recordings are in your backlog?', 'ඉතිරි පටිගත කිරීම් මොනවාද?', 'Ithuru recordings monawada?'),
      );
    const plan = projection?.plan ?? compare(calendar)[intent === 'repair' ? 'repair' : 'earliest'];
    turn.check();
    if (plan.status !== 'resolved')
      return clarify(
        plan.status === 'lock-conflict'
          ? say(
              'Which conflicting block can move?',
              'මාරු කළ හැකි කාල කොටස කුමක්ද?',
              'Move karanna puluwan block eka mokakda?',
            )
          : say(
              'Which smaller date range should I check?',
              'කෙටි දින පරාසයක් තෝරන්න.',
              'Podi date range ekak thoranna.',
            ),
      );
    const header =
      say('Preview only', 'පෙරදසුන පමණි', 'Preview eka witharai') +
      ' · ' +
      plan.minutes +
      ' min · ' +
      calendar.zone;
    const activity = (id: string) => {
      const replay = projection?.appended.findIndex((w) => w.id === id) ?? -1;
      if (!display || replay < 0 || !projection) return taskLabel(id);
      return (
        say('Replay', 'පටිගත කිරීම', 'Replay') + ' ' + (replay + 1) + ' · ' +
        subjectLabel(projection.appended[replay].subject)
      );
    };
    const rows = plan.blocks.map((b) => b.date + ' ' + fmt(b.start) + '–' + fmt(b.end) + ' · ' + activity(b.id));
    const missing = plan.missing.map(
      (m) => activity(m.id) + ' · ' + (m.minutes ? m.minutes + ' min · ' : '') + m.reason.replaceAll('-', ' '),
    );
    const returns = Object.entries(projection?.returns ?? {}).map(
      ([subject, d]) =>
        subjectLabel(subject) +
        ' · ' +
        (d
          ? say('Projected live return ', 'සජීවී පන්තියට යා හැකි දිනය ', 'Live class yanna puluwan date eka ') + d
          : say('Return unconfirmed', 'දිනය තහවුරු නැහැ', 'Date eka confirm na')),
    );
    const explanation = projection?.questions.map((q) => q.split(': ').at(-1)) ?? [];
    const message = [header, ...returns, ...rows, ...missing, ...explanation].join('\n');
    turn.check();
    return { kind: 'plan', intent, message, plan } as const;
  } catch {
    return denied;
  }
}
