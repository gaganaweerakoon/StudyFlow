import type { PracticeAttempt, PracticeQuiz, QuizQuestion, Subject } from '../types/studyflow';
import { isExactObjectiveAnswer } from '../utils/objectiveQuiz';
import { gradePracticeTest } from '../utils/studyLogic';
import type { SyllabusScope } from '../utils/syllabusHierarchy';

type PracticeScope = Partial<SyllabusScope> & { quizId?:string };

const boundedId=(id:unknown): id is string =>
    typeof id==='string' && id.length>0 && id.length<=160 && !/[\u0000-\u001f\u007f]/u.test(id);

function uniqueById<T extends {id:string}>(rows:readonly T[], id:string|undefined):T|undefined {
  if (!id) return;
  const hits=rows.filter(row=>row.id===id);
  return hits.length===1 ? hits[0] : undefined;
}

function activeUnit(subject:Subject,id:string|undefined) {
  const unit=uniqueById(subject.units??[],id);
  return unit && !unit.archived ? unit : undefined;
}
function activeChapter(subject:Subject,id:string|undefined) {
  const chapter=uniqueById(subject.chapters,id);
  return chapter && !chapter.archived && (!chapter.unitId || activeUnit(subject,chapter.unitId)) ? chapter : undefined;
}

/** Only these owned, visible, bounded rows may feed Practice metadata or its diagnostics. */
export function projectPracticeQuizzes(quizzes:readonly PracticeQuiz[], subjects:readonly Subject[], scope:PracticeScope, limit:number) {
  const subject = uniqueById(subjects,scope.subjectId);
  if (scope.subjectId !== undefined && (!subject || subject.archived)) return [];
  if (scope.unitId !== undefined && (!subject || !activeUnit(subject,scope.unitId))) return [];
  if (scope.chapterId !== undefined) {
    const chapter=subject && activeChapter(subject,scope.chapterId);
    if (!chapter || (scope.unitId!==undefined && chapter.unitId!==scope.unitId)) return [];
  }
  const ids=new Map<string,number>();
  for(const quiz of quizzes) ids.set(quiz.id,(ids.get(quiz.id)??0)+1);
  return quizzes.filter(quiz=>{
    if (!boundedId(quiz.id) || ids.get(quiz.id)!==1 || typeof quiz.title!=='string' || !quiz.title.trim() || !Array.isArray(quiz.questions) ||
        (scope.quizId !== undefined && quiz.id !== scope.quizId) ||
        (scope.subjectId !== undefined && quiz.subjectId !== scope.subjectId)) return false;
    const owner=uniqueById(subjects,quiz.subjectId);
    if (quiz.subjectId && (!owner || owner.archived)) return false;
    const units=Array.isArray(quiz.syllabusLinks?.unitIds)?quiz.syllabusLinks.unitIds:[];
    const chapters=Array.isArray(quiz.syllabusLinks?.chapterIds)?quiz.syllabusLinks.chapterIds:[];
    if (scope.chapterId !== undefined) return chapters.includes(scope.chapterId);
    if (scope.unitId !== undefined) return units.includes(scope.unitId) ||
      Boolean(owner && chapters.some(id=>activeChapter(owner,id)?.unitId===scope.unitId));
    return true;
  }).slice(0,limit);
}

/** Construct Practice wire fields explicitly; persisted nested JSON is never sent. */
export function practiceQuizWireMetadata(quiz:PracticeQuiz, subjects:readonly Subject[], scope:PracticeScope) {
  const owner=boundedId(quiz.subjectId)?uniqueById(subjects,quiz.subjectId):undefined;
  const owned=owner && !owner.archived ? owner : undefined;
  const refs=(value:unknown, allowed:(id:string)=>boolean)=> Array.isArray(value)
    ? [...new Set(value.filter((id):id is string=>boundedId(id) && allowed(id)))].slice(0,8)
    : [];
  const units=refs(quiz.syllabusLinks?.unitIds,id=>Boolean(owned && activeUnit(owned,id)) &&
    (scope.unitId===undefined || scope.unitId===id) &&
    (scope.chapterId===undefined || Boolean(owned && activeChapter(owned,scope.chapterId)?.unitId===id)));
  const chapters=refs(quiz.syllabusLinks?.chapterIds,id=>{
    const chapter=owned && activeChapter(owned,id);
    return Boolean(chapter && (scope.chapterId===undefined || scope.chapterId===id) &&
      (scope.unitId===undefined || scope.unitId===chapter.unitId));
  });
  return {
    id:quiz.id,
    title:quiz.title.replace(/\s+/gu,' ').trim().slice(0,120),
    subjectId:owned?.id,
    syllabusLinks:units.length||chapters.length?{
      ...(units.length?{unitIds:units}:{}),
      ...(chapters.length?{chapterIds:chapters}:{}),
    }:undefined,
    lastScore:typeof quiz.lastScore==='number' && Number.isInteger(quiz.lastScore) &&
      quiz.lastScore>=0 && quiz.lastScore<=100?quiz.lastScore:undefined,
    questionCount:quiz.questions.length,
  };
}

const record=(input:unknown): input is Record<string,unknown> =>
  !!input && typeof input==='object' && !Array.isArray(input);

function attemptTime(value:unknown):number|undefined {
  // Current attempts are UTC ISO instants. Older date-only snapshots are
  // usable, but a rolled-over day, unknown locale or tied latest isn't.
  if (typeof value!=='string' || !/^(?!0000)\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/u.test(value)) return;
  const parsed = new Date(value.length===10 ? value+'T00:00:00Z' : value);
  const millis=parsed.getTime();
  if (Number.isFinite(millis) &&
      parsed.toISOString().slice(0,value.length===10?10:19)===value.slice(0,value.length===10?10:19)) return millis;
}

function uniqueLatest(attempts:unknown):PracticeAttempt|undefined {
  if (!Array.isArray(attempts) || attempts.length===0) return;
  let latest:PracticeAttempt|undefined, time=-Infinity, tied=false;
  const ids=new Set<string>();
  for(const attempt of attempts) {
    if (!record(attempt)) return;
    const at=attemptTime(attempt.at);
    if (at===undefined) return;
    if (attempt.id!==undefined) {
      if (typeof attempt.id!=='string' || !attempt.id || ids.has(attempt.id)) return;
      ids.add(attempt.id);
    }
    if (at>time) { time=at;latest=attempt as unknown as PracticeAttempt;tied=false; }
    else if(at===time) tied=true;
  }
  return tied ? undefined : latest;
}

function validQuestion(q:unknown):q is QuizQuestion {
  if (!record(q) || typeof q.id!=='string' || !q.id || typeof q.prompt!=='string' || !q.prompt.trim() ||
      typeof q.topic!=='string' || typeof q.correctAnswer!=='string' || !q.correctAnswer.trim() ||
      (q.rubric!==undefined && typeof q.rubric!=='string')) return false;
  if (q.type==='short') return q.options===undefined;
  if (q.type!=='mcq' && q.type!=='multi') return false;
  return Array.isArray(q.options) && q.options.length>=2 &&
    Array.from(q.options).every(option=>typeof option==='string' && option.trim() &&
      (q.type!=='multi' || !/[\r\n]/u.test(option))) && new Set(q.options).size===q.options.length;
}

function matchesCurrentQuestion(q:QuizQuestion, r:QuizQuestion):boolean {
  return q.id===r.id && q.type===r.type && q.topic===r.topic && q.prompt===r.prompt &&
    q.correctAnswer===r.correctAnswer && q.rubric===r.rubric &&
    q.options?.length===r.options?.length && (!q.options || q.options.every((option,i)=>option===r.options?.[i]));
}

/** Replays only the same owned questions under their recorded grading policy.
 * Do not use feedback text, keys, raw selections, or guessed marks as diagnostics. */
export function readOwnedWeakTopics(quiz:PracticeQuiz):string[] {
  const latest=uniqueLatest(quiz.attempts);
  const review=latest?.review;
  const version=review?.objectiveScoring;
  if (!latest || !record(review) || (version!==undefined && version!=='exact-v1') ||
      !Number.isInteger(latest.score) || latest.score<0 || latest.score>100 ||
      (quiz.lastScore!==undefined && quiz.lastScore!==latest.score) ||
      !Array.isArray(quiz.questions) || !Array.isArray(review.questions) ||
      quiz.questions.length===0 || review.questions.length!==quiz.questions.length ||
      !record(review.answers) || !record(review.marks)) return [];
  const scoring=version==='exact-v1'?'exact-v1':'legacy-review';
  const owned=new Map<string,QuizQuestion>();
  for (const q of quiz.questions) {
    if (!validQuestion(q) || owned.has(q.id)) return [];
    owned.set(q.id,q);
  }
  const seen=new Set<string>();
  for (const q of review.questions) {
    if (!validQuestion(q) || seen.has(q.id)) return [];
    const current=owned.get(q.id);
    if (!current || !matchesCurrentQuestion(current,q) ||
        (scoring==='exact-v1' && q.type!=='short' && !isExactObjectiveAnswer(q,q.correctAnswer))) return [];
    seen.add(q.id);
  }
  const answers:Record<string,string>=Object.create(null);
  for (const [id,answer] of Object.entries(review.answers)) {
    const q=owned.get(id);
    if (!q || typeof answer!=='string') return [];
    if (answer.trim() && q.type!=='short') {
      const selected=q.type==='multi'?answer.split(/\r?\n/u):[answer];
      if (new Set(selected).size!==selected.length || !selected.every(choice=>q.options!.includes(choice))) return [];
    }
    answers[id]=answer;
  }
  if (!Object.values(answers).some(answer=>answer.trim())) return [];
  const short:Record<string,boolean>=Object.create(null);
  for (const [id,mark] of Object.entries(review.marks)) {
    const q=owned.get(id);
    if (!q || !record(mark) || typeof mark.correct!=='boolean' || typeof mark.feedback!=='string') return [];
    if (q.type==='short') {
      if (mark.correct && !answers[id]?.trim()) return [];
      short[id]=mark.correct;
    } else if (mark.correct !== Boolean(gradePracticeTest([q],answers,short,scoring).correctCount)) return [];
  }
  const replay=gradePracticeTest(review.questions,answers,short,scoring);
  if (replay.scorePercent!==latest.score) return [];
  return replay.weakTopics.map(topic=>topic.trim().replace(/\s+/gu,' ').slice(0,120)).filter(Boolean);
}
