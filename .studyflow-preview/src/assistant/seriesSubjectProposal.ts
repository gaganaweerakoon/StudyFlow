import type { LegacyArchive } from '../domain/workspaceTypes';
import type { StudySession, Subject } from '../types/studyflow';
import type { SeriesSubjectCommit, WorkspaceEdit } from './editTypes';

export type { SeriesSubjectCommit };

type Row = LegacyArchive[string][number];
type SubjectLabel = Pick<Subject, 'id' | 'name' | 'code' | 'archived'>;
type SeriesWorkspace = {
  recurringSeries: Row[];
  sessions: StudySession[];
  savedSessions: StudySession[];
  subjects: SubjectLabel[];
  legacyArchive?: LegacyArchive;
};

export const SERIES_SUBJECT_GUIDANCE =
  'No series was changed. Try: Change the subject of the entire recurring Physics series "Weekly revision" to Maths.';
export const SERIES_SUBJECT_UNAVAILABLE =
  'No series was changed. The reviewed series, subject, or workspace changed. Check Planner and request it again.';
export const SERIES_SUBJECT_SAVE_UNVERIFIED =
  'Pip could not verify that the series subject was saved. Check Planner before trying again.';

const comparable = (value: string) => value.trim().normalize('NFC').toLowerCase();
const labelMatches = (subject: SubjectLabel, text: string) =>
  [subject.name, subject.code].some(value => value && comparable(value) === comparable(text));
export const recurringSubjectId = (row: Row) => typeof row.studyflowSubjectId === 'string'
  ? row.studyflowSubjectId : row.subject_id == null ? '' : `legacy-subject-${row.subject_id}`;
const isStudySeries = (row: Row) => row.blockType === undefined || row.blockType === 'study' || row.blockType === 'class';

export interface SeriesSubjectBinding {
  seriesId: number;
  occurrenceId: string;
  occurrenceDate: string;
  start: number;
  duration: number;
  baseline: Row;
  title: string;
  fromSubjectId: string;
  fromSubjectLabel: string;
  toSubjectId: string;
  toSubjectLabel: string;
}
export interface SeriesSubjectApproved extends SeriesSubjectBinding {
  epoch: number;
  stillAuthorized: () => boolean;
}

function oneLiveLabel(subjects: SubjectLabel[], name: string) {
  const hits = subjects.filter(subject => !subject.archived && labelMatches(subject, name));
  return hits.length === 1 && subjects.filter(subject => subject.id === hits[0].id).length === 1 ? hits[0] : undefined;
}

function findRepresentative(workspace: SeriesWorkspace, seriesId:number, today: string) {
  const prefix = `legacy-series-${seriesId}-`;
  const saved = new Set(workspace.savedSessions.map(x => x.id));
  const overridden = new Set((workspace.legacyArchive?.recurrence_overrides ?? []).filter(x => x.series_id === seriesId)
    .map(x => prefix + String(x.occurrence_date)));
  const counts=new Map<string,number>();
  for (const session of workspace.sessions) counts.set(session.id,(counts.get(session.id) ?? 0)+1);
  return workspace.sessions.filter(x => x.recurring && x.id.startsWith(prefix) && !saved.has(x.id) && !overridden.has(x.id) &&
      x.date >= today && x.id === prefix + x.date && counts.get(x.id) === 1)
    .slice().sort((a,b) => a.date.localeCompare(b.date) || a.startHour - b.startHour)[0];
}

export function couldBeSeriesSubjectRequest(input: string) {
  return /^(?:please\s+)?(?:change|set|update)\s+(?:the\s+)?subject\s+of\b[^\r\n]*\bseries\b/iu.test(input.trim());
}

export function resolveSeriesSubjectRequest(input: string, workspace: SeriesWorkspace, today: string):
  { ok:true; binding:SeriesSubjectBinding } | { ok:false; message:string } {
  const trimmed=input.trim();
  const match = trimmed.length <= 440 && trimmed.match(
    /^(?:please\s+)?change\s+the\s+subject\s+of\s+the\s+entire\s+recurring\s+([^"“”\r\n]{1,120}?)\s+series\s+(?:"([^"“”\r\n]{1,140})"|“([^"“”\r\n]{1,140})”)\s+to\s+([^".!?“”\r\n]{1,120})[.!]?$/iu,
  );
  if (!match) return {ok:false,message:SERIES_SUBJECT_GUIDANCE};
  const [, previous, straightTitle, curlyTitle, requested]=match;
  const from = oneLiveLabel(workspace.subjects, previous);
  const to = oneLiveLabel(workspace.subjects, requested);
  if (!from || !to) return {ok:false,message:'No series was changed. Use the exact names of two active subjects.'};
  const title = comparable(straightTitle ?? curlyTitle);
  const matches = workspace.recurringSeries.filter(row => typeof row.title === 'string' &&
    comparable(row.title) === title && recurringSubjectId(row) === from.id);
  const found=matches[0];
  if (matches.length !== 1 || !found || !isStudySeries(found) ||
      typeof found.id !== 'number' || !Number.isSafeInteger(found.id) || found.id < 1 ||
      typeof found.title !== 'string' || workspace.recurringSeries.filter(row => row.id === found.id).length !== 1)
    return {ok:false,message:'No series was changed. Use the unique title of a recurring study series in the original subject.'};
  if (from.id === to.id) return {ok:false,message:'Nothing changed. That recurring series already uses the requested subject.'};
  const occurrence=findRepresentative(workspace,found.id,today);
  if (!occurrence || occurrence.subjectId !== from.id) return {ok:false,message:SERIES_SUBJECT_UNAVAILABLE};
  return {ok:true,binding:{
    seriesId:found.id,occurrenceId:occurrence.id,occurrenceDate:occurrence.date,start:occurrence.startHour,
    duration:occurrence.durationHours,baseline:found,title:found.title,
    fromSubjectId:from.id,fromSubjectLabel:from.name,toSubjectId:to.id,toSubjectLabel:to.name,
  }};
}

export function matchesSeriesSubjectAction(binding: SeriesSubjectBinding, action: string, input: unknown) {
  if (action !== 'update_event' || !input || typeof input !== 'object' || Array.isArray(input)) return false;
  const args=input as Record<string,unknown>;
  return Object.keys(args).length === 3 && args.id === binding.occurrenceId && args.scope === 'series' &&
    args.subjectId === binding.toSubjectId;
}

export function seriesSubjectBaselineMatches(workspace: SeriesWorkspace, binding: SeriesSubjectBinding) {
  const from=oneLiveLabel(workspace.subjects,binding.fromSubjectLabel);
  const to=oneLiveLabel(workspace.subjects,binding.toSubjectLabel);
  const titleMatches=workspace.recurringSeries.filter(row=>typeof row.title==='string' &&
    comparable(row.title)===comparable(binding.title) && recurringSubjectId(row)===binding.fromSubjectId);
  const occurrence=findRepresentative(workspace,binding.seriesId,binding.occurrenceDate);
  return from?.id===binding.fromSubjectId && from.name===binding.fromSubjectLabel &&
    to?.id===binding.toSubjectId && to.name===binding.toSubjectLabel &&
    workspace.recurringSeries.filter(row=>row.id===binding.seriesId).length===1 &&
    titleMatches.length===1 && titleMatches[0]===binding.baseline &&
    Boolean(occurrence && occurrence.id===binding.occurrenceId && occurrence.startHour===binding.start &&
      occurrence.durationHours===binding.duration && occurrence.subjectId===binding.fromSubjectId);
}

export function patchSeriesSubjectRow(binding: SeriesSubjectBinding): Row {
  const exactLegacy = /^legacy-subject-([1-9][0-9]*)$/.exec(binding.toSubjectId);
  const id = exactLegacy ? Number(exactLegacy[1]) : null;
  return {...binding.baseline,studyflowSubjectId:binding.toSubjectId,subject_id:Number.isSafeInteger(id) ? id : null};
}

export function makeSeriesSubjectEdit(binding: SeriesSubjectApproved): WorkspaceEdit {
  let tried=false;
  return {
    action:'update_event',confirmation:true,reviewKind:'approval',
    title:`Change entire recurring series “${binding.title}” · ${binding.fromSubjectLabel} → ${binding.toSubjectLabel}`,
    details:['Changes the subject on the series template. Timing and saved exceptions stay unchanged.'],
    success:`Changed the recurring series “${binding.title}” from ${binding.fromSubjectLabel} to ${binding.toSubjectLabel}.`,
    route:'planner',routeLabel:'Open Planner',itemId:()=>binding.occurrenceId,
    apply:()=>false, // never use the generic optimistic write or its retry path
    async commitSeriesSubject(current) {
      if (tried || !binding.stillAuthorized() || !seriesSubjectBaselineMatches(current,binding)) return 'unavailable';
      tried=true;
      return current.commitRecurringSubject(binding);
    },
  };
}
