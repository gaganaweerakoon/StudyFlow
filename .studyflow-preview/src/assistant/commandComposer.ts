import type { Subject } from '../types/studyflow';
import { chapterOptions, commands, mentionToken, parseCommand, resolveCommandScope, visibleSubjects } from './commands';

export function commandComposer(draft: string, subjects: Subject[]) {
  const head = draft.match(/^\/[a-z]+/i)?.[0];
  const tail = head ? draft.slice(head.length).trimStart() : '';
  const tokens = tail.match(/^(?:@\{[^}]+\}(?:\s+|$)){1,2}/)?.[0] ?? '';
  const prefix = tokens ? head + ' ' + tokens.trimEnd() + ' ' : '';
  const selected = prefix ? parseCommand(prefix) : undefined;
  const chips = selected ? resolveCommandScope(selected, subjects) : undefined;
  const text = prefix && chips?.error === undefined
    ? head + ' ' + tail.slice(tokens.length) : draft;
  const update = (replacement: string) => {
    if (!head || !prefix || chips?.error !== undefined) return replacement;
    if (replacement !== head && !replacement.startsWith(head + ' ')) return replacement;
    return prefix + replacement.slice(head.length).trimStart();
  };

  const partial = text.trim().match(/^\/([a-z]*)$/i)?.[1]?.toLowerCase();
  const commandMenu = partial !== undefined && !Object.hasOwn(commands, partial);
  const menu = commandMenu ? Object.entries(commands)
    .filter(([name]) => name.startsWith(partial))
    .map(([name, spec]) => ({ label: '/' + name, detail: spec.description, value: '/' + name + ' ' })) : [];

  const parsed = parseCommand(draft);
  const search = text.match(/^\/[a-z]+ @([^@\n"]*)$/i)?.[1];
  if (parsed && commands[parsed.name].scope && search !== undefined && !search.includes('{') &&
      (selected?.refs.length ?? 0) < 2 && chips?.error === undefined) {
    const options = chips?.subject
      ? chapterOptions(chips.subject).map(({ chapter, label }) => ({ id: chapter.id, label: chapter.title, detail: label }))
      : visibleSubjects(subjects).map(subject => ({ id: subject.id, label: subject.name, detail: subject.code }));
    const term = search.normalize('NFC').trim().toLowerCase();
    return { text, update, chips, picking: chips?.subject ? 'Choose chapter' : 'Choose subject',
      menu: options.filter(option => (option.label + ' ' + option.detail).normalize('NFC').toLowerCase().includes(term))
        .map(option => ({ label: option.label, detail: option.detail, value: (prefix || '/' + parsed.name + ' ') + mentionToken(option.id) + ' ' })) };
  }
  return { text, update, chips, menu, picking: commandMenu ? 'Pip commands' : undefined };
}
