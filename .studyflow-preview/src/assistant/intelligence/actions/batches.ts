import type { WorkspaceSnapshot } from '../../../domain/workspaceTypes';
import type { QuizQuestion, PracticeAttempt, StudySession } from '../../../types/studyflow';
import { isAgendaDate, planCalendarOccupancyOnDate } from '../../../utils/agendaDate';
import { free } from '../../learning/planning';

export type Batch =
  | { kind:'pack'; title:string; note?:string; cards?:{front:string; back:string; hint:string}[];
      quiz?:{questions:QuizQuestion[]; attempts:PracticeAttempt[]; minutes:number} }
  | { kind:'blocks'; rows:Omit<StudySession,'id'|'linkedTaskId'>[] };

export type BatchRows = Partial<Pick<WorkspaceSnapshot,'notes'|'decks'|'quizzes'|'flashcards'|'sessions'>>;
function requireValid(ok:unknown): asserts ok {
  if (!ok) throw Error('Review the selected study materials and calendar again.');
}
function label(value:string) {
  requireValid(typeof value === 'string' && value.trim() && value.length <= 12000);
  return value;
}

// Only additions. Reconstruct records and stable IDs from the reviewed input.
// Keep the first target ID in the receipt for readback and duplicate detection.
export function batchRows(data:WorkspaceSnapshot, subjectId:string, id:string, change:Batch): BatchRows {
  const rows:BatchRows = {};
  if (change.kind==='blocks') {
    requireValid(change.rows.length>0 && change.rows.length<=5 &&
      new Set(change.rows.map(r=>r.date)).size===change.rows.length);
    rows.sessions = change.rows.map((r,i)=>{
      requireValid(isAgendaDate(r.date) && r.subjectId===subjectId && r.status==='upcoming' &&
        r.startHour>=0 && Number.isInteger(r.startHour*4) && r.startHour+r.durationHours<=24 &&
        [15,25,30,45,60].includes(r.durationHours*60) &&
        free(r, date=>planCalendarOccupancyOnDate(data,date), new Date()));
      return {id:i ? id+'-'+i : id, subjectId, title:label(r.title), status:'upcoming', date:r.date,
        dayIndex:(new Date(r.date+'T12:00:00').getDay()+6)%7, startHour:r.startHour,
        durationHours:r.durationHours, blockType:'study', countsTowardStudy:true};
    });
  } else {
    const title=label(change.title);
    requireValid(change.note || change.cards || change.quiz);
    if (change.note !== undefined) {
      requireValid(change.note.trim() && change.note.length<=100000);
      rows.notes=[{id,subjectId,title,content:change.note,folderId:'notes',tags:['Pip'],pinned:false,
        attachments:[],pdfHighlights:[],linkedResources:[],updatedAt:'Just now'}];
    }
    if (change.cards) {
      requireValid(change.cards.length && change.cards.length<=100);
      const deckId=rows.notes ? id+'-deck' : id;
      rows.decks=[{id:deckId,subjectId,title,description:'Pip study pack',lastReviewed:'',retentionRate:0}];
      rows.flashcards=change.cards.map((c,i)=>({id:id+'-card-'+i,deckId,front:label(c.front),back:label(c.back),
        hint:c.hint,intervalDays:1,easeFactor:2.5,dueToday:true,mastery:'new'}));
    }
    if (change.quiz) {
      const {questions,attempts,minutes}=change.quiz;
      requireValid(Number.isInteger(minutes) && minutes>0 && minutes<=1440 && questions.length &&
        questions.length<=100 && new Set(questions.map(q=>q.id)).size===questions.length &&
        questions.every(q=>q.type==='mcq' && label(q.prompt) && q.options?.includes(label(q.correctAnswer))) &&
        attempts.every(a=>Number.isFinite(a.score) && a.score>=0 && a.score<=100));
      rows.quizzes=[{id:rows.notes||rows.decks?id+'-quiz':id,title,subjectId,questions,durationMinutes:minutes,
        difficulty:'Exam Level',attempts,...(attempts.length ? {lastScore:attempts.at(-1)!.score}:{}),
        ...(rows.notes ? {sourceNoteId:id}:{})}];
    }
  }
  for (const key of Object.keys(rows) as (keyof BatchRows)[]) {
    const existing = new Set(data[key].map(row=>row.id));
    requireValid(rows[key]!.every(row=>!existing.has(row.id)));
  }
  return rows;
}
