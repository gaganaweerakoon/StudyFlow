import type { NoteItem, Subject } from '../types/studyflow';
import { chapterNumber, isChapterArchived, normalizeSyllabus, stripSyllabusNumberPrefix, type SyllabusScope } from '../utils/syllabusHierarchy';

type DestinationLevel = 'unit' | 'chapter';

export interface NoteDestination {
  subjectId?: string;
  unitId?: string;
  chapterId?: string;
  question?: string;
}

export function noteDestination(
  prompt: string,
  subjects: Subject[],
  previous?: NoteItem,
  selectedSubjectId?: string,
  requiredLevel?: DestinationLevel,
  focused?: SyllabusScope,
): NoteDestination {
  const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase().trim();
  const text = ' ' + normalize(prompt).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ') + ' ';
  const mentions = (value: string) => value.split(/\s+[–—-]\s+/).some(part => {
    const term = normalize(part).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    return term && text.includes(' ' + term + ' ');
  });
  const sameUnit = /\bsame unit\b/i.test(prompt);
  const matches = subjects.filter(s => !s.archived && [s.id, s.code, s.name].some(mentions));
  if (!matches.length && sameUnit && previous) {
    const subject = subjects.find(s => s.id === previous.subjectId && !s.archived);
    if (subject) matches.push(subject);
  }
  if (!matches.length && selectedSubjectId) {
    const selected = subjects.find(subject => subject.id === selectedSubjectId && !subject.archived);
    if (selected) matches.push(selected);
  }
  if (matches.length !== 1) return { question: 'Which subject should I save the note in?' };
  const subject = normalizeSyllabus(matches[0]);
  const units = subject.units ?? [];
  const linked = previous?.subjectId === subject.id ? previous.syllabusLinks?.unitIds : undefined;
  const number = /\bunit\s*0*(\d+)\b/i.exec(prompt);
  const named = units.filter(u => mentions(stripSyllabusNumberPrefix(u.title)) || mentions(u.id));
  const numbered = number ? units[Number(number[1]) - 1] : undefined;
  if ((number && !numbered) || named.length > 1 || (numbered && named.some(u => u.id !== numbered.id))) {
    return { subjectId: subject.id, question: 'Which unit in ' + subject.name + ' should hold this note?' };
  }
  const remembered = sameUnit && linked?.length === 1 ? units.find(u => u.id === linked[0]) : undefined;
  const unit = numbered ?? named[0] ?? remembered;
  if (unit?.archived) return { subjectId: subject.id, question: 'Which active unit in ' + subject.name + ' should hold this note?' };
  const chapterRequested = requiredLevel === 'chapter' || /\bchapter\b/i.test(prompt);
  const chapterRef = /\bchapter\s+(\d+\.\d+)\b/i.exec(prompt)?.[1];
  const chapters = subject.chapters.filter(chapter => !isChapterArchived(subject, chapter) &&
    (!unit || chapter.unitId === unit.id) &&
    (chapterRef ? chapterNumber(subject, chapter.id) === chapterRef :
      mentions(chapter.id) || mentions(stripSyllabusNumberPrefix(chapter.title))));
  // A named unit may share a title with one of its chapters. An explicit unit request takes precedence.
  if (chapters.length === 1 && (chapterRequested || (!unit && requiredLevel !== 'unit' && !/\bunit\b/i.test(prompt)))) {
    return { subjectId: subject.id, chapterId: chapters[0].id };
  }
  if (!unit && chapters.length === 0 && !chapterRef && !sameUnit && focused?.subjectId === subject.id) {
    if (focused.chapterId && requiredLevel !== 'unit' && (!/\bunit\b/i.test(prompt) || chapterRequested)) {
      return { subjectId: subject.id, chapterId: focused.chapterId };
    }
    if (focused.unitId && !chapterRequested) return { subjectId: subject.id, unitId: focused.unitId };
  }
  if (chapterRequested || (!unit && chapters.length > 1)) {
    return { subjectId: subject.id, question: 'Which chapter in ' + subject.name + ' should hold this note?' };
  }
  if (!unit && (requiredLevel === 'unit' || /\bunit\b/i.test(prompt))) return { subjectId: subject.id, question: 'Which unit in ' + subject.name + ' should hold this note?' };
  return { subjectId: subject.id, unitId: unit?.id };
}

export function resolveNoteClarification(
  answer: string,
  subjects: Subject[],
  originalRoutingText: string,
  subjectId?: string,
) {
  const level = /\bchapter\b/i.test(originalRoutingText) ? 'chapter'
    : /\bunit\b/i.test(originalRoutingText) ? 'unit' : undefined;
  const destination = noteDestination(answer, subjects, undefined, subjectId, level);
  if (subjectId || !destination.subjectId || destination.unitId || destination.chapterId) return destination;
  // A unit supplied in the original request still applies when the user supplies its subject.
  return noteDestination(originalRoutingText, subjects.filter(subject => subject.id === destination.subjectId), undefined, destination.subjectId);
}
