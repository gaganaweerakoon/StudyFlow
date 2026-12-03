import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  resolvePdfStudyNoteDestination as resolve, revalidatePdfStudyNoteDestination as revalidate,
  type PdfStudyNoteDestinationPath, type PdfStudyNoteDestinationScope, type PdfStudyNoteSyllabusSubject,
} from './pdfStudyNoteDestination';

const scope: PdfStudyNoteDestinationScope = {workspaceId: 'workspace-1', runId: 'coverage-run-1', subjectId: 'chem'};
const path: PdfStudyNoteDestinationPath = {subjectId: 'chem', unitId: 'redox', chapterId: 'intro-redox'};
const chemistry: PdfStudyNoteSyllabusSubject = {
  id: 'chem', name: 'රසායන විද්‍යාව', code: 'CHEM',
  units: [
    {id: 'structure', title: '2. Structure & bonding'},
    {id: 'energetics', title: 'ශක්ති විද්‍යාව'},
    {id: 'redox', title: '෭. රසායනික ගණනය'},
  ],
  chapters: [
    {id: 'intro-structure', unitId: 'structure', title: '2.1 Introduction'},
    {id: 'intro-redox', unitId: 'redox', title: '7.1 Introduction'},
    {id: 'sinhala-redox', unitId: 'redox', title: '7.2 ඔක්සිකරණය සහ ඔක්සිහරණය'},
    {id: 'chap-bond', unitId: 'structure', title: 'Café bonds'},
    {id: 'chap-name', unitId: 'structure', title: '2-methyl compounds'},
  ],
};
const physics: PdfStudyNoteSyllabusSubject = {
  id: 'phys', name: 'Physics', code: 'PHY',
  units: [{id: 'mechanics', title: '7. Mechanics'}],
  chapters: [{id: 'intro-redox', unitId: 'mechanics', title: 'Introduction'}],
};
const all = [chemistry, physics];
const hint = (data: unknown, subjects = all) => resolve(subjects, scope, {kind: 'machine_hint', hint: data});
const pick = (selection = path, subjects = all) => resolve(subjects, scope, {kind: 'explicit', path: selection});
const unitPath = {subjectId: path.subjectId, unitId: path.unitId};

test('explicit chapter and explicit unit-only placement validate exact IDs and actual hierarchy', () => {
  const result = pick();
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') return;
  assert.deepEqual(result.binding.path, path);
  assert.deepEqual(result.display, {subject: chemistry.name, unit: '෭. රසායනික ගණනය', chapter: '7.1 Introduction'});
  const unit = pick(unitPath);
  assert.equal(unit.status, 'ready');
  if (unit.status === 'ready') {
    assert.deepEqual(unit.binding.path, unitPath);
    assert.equal(unit.display.chapter, undefined);
  }
  assert.deepEqual(pick({...path, unitId: 'structure'}), {status: 'blocked', reason: 'destination_unavailable'});
  assert.deepEqual(pick({...path, subjectId: 'phys', unitId: 'mechanics'}), {status: 'blocked', reason: 'outside_scope'});
  assert.deepEqual(pick({subjectId: 'chem'} as PdfStudyNoteDestinationPath), {status: 'blocked', reason: 'invalid_selection'});
  // @ts-expect-error an accidental untyped intent does not become an explicit selection
  assert.deepEqual(resolve(all, scope, {kind: 'other', path}), {status: 'blocked', reason: 'invalid_selection'});
});

test('no selection does not default, even in a single-subject or single-unit catalogue', () => {
  assert.deepEqual(resolve([physics], {workspaceId: 'workspace-1', runId: 'run-1', subjectId: 'phys'}, {kind: 'none'}),
    {status: 'blocked', reason: 'no_selection'});
  assert.deepEqual(hint({subject: 'CHEM'}), {status: 'blocked', reason: 'invalid_hint'});
});

test('machine match cannot authorize saving and can be explicitly picked instead', () => {
  const result = hint({subject: 'chem', unit: {number: 7}, chapter: 'introduction'});
  assert.equal(result.status, 'suggestion');
  if (result.status !== 'suggestion') return;
  assert.deepEqual(result.path, path);
  assert.equal(result.requiresConfirmation, true);
  assert.ok(!('binding' in result));
  // @ts-expect-error a suggested tuple is deliberately not accepted as an explicit binding
  assert.deepEqual(revalidate(all, scope, path, result), {status: 'blocked', reason: 'invalid_selection'});
  const confirmed = pick(result.path);
  assert.equal(confirmed.status, 'ready');
  if (confirmed.status !== 'ready') return;
  assert.equal(revalidate(all, scope, result.path, confirmed.binding).status, 'ready');
});

test('plain prose, substring evidence, unknown fields and machine-supplied IDs are never placement', () => {
  assert.deepEqual(hint('CHEM > Unit 7 > Introduction'), {status: 'blocked', reason: 'invalid_hint'});
  assert.deepEqual(hint({subject: 'CHEM', unit: {number: 7}, chapterId: 'intro-redox'}), {status: 'blocked', reason: 'invalid_hint'});
  assert.deepEqual(hint({subject: 'CHEM', unit: {id: 'redox'}}), {status: 'blocked', reason: 'invalid_hint'});
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'intro'}), {status: 'blocked', reason: 'no_match'});
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'Introduction\u202E'}), {status: 'blocked', reason: 'invalid_hint'});
  assert.deepEqual(hint({subject: 'CHEM\n', chapter: 'Introduction'}), {status: 'blocked', reason: 'invalid_hint'});
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'methyl compounds'}), {status: 'blocked', reason: 'no_match'});
});

test('duplicate chapter titles stay ambiguous across units without matching unit evidence', () => {
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'Introduction'}), {status: 'blocked', reason: 'ambiguous_match'});
  const result = hint({subject: 'CHEM', unit: {title: 'structure & bonding'}, chapter: 'Introduction'});
  assert.equal(result.status, 'suggestion');
  if (result.status === 'suggestion') {
    assert.deepEqual(result.path, {subjectId: 'chem', unitId: 'structure', chapterId: 'intro-structure'});
  }
  assert.deepEqual(hint({subject: 'CHEM', unit: {title: 'Structure & bonding'}, chapter: '7.1 Introduction'}),
    {status: 'blocked', reason: 'no_match'});
  const repeatedCodes = [...all, {...physics, code: 'chem'}];
  assert.deepEqual(hint({subject: 'CHEM', unit: {number: 7}}, repeatedCodes), {status: 'blocked', reason: 'ambiguous_match'});
});

test('unit numbers use explicit syllabus evidence, not positions, and conflicting title/number fails', () => {
  const reverse = [{...chemistry, units: [...chemistry.units!].reverse()}, physics];
  for (const subjects of [all, reverse]) {
    const result = hint({subject: 'CHEM', unit: {number: '෭'}}, subjects);
    assert.equal(result.status, 'suggestion');
    if (result.status === 'suggestion') assert.deepEqual(result.path, unitPath);
    assert.deepEqual(hint({subject: 'CHEM', unit: {number: 1}}, subjects), {status: 'blocked', reason: 'no_match'});
    assert.deepEqual(hint({subject: 'CHEM', unit: {title: 'Structure & bonding', number: 7}}, subjects), {status: 'blocked', reason: 'no_match'});
    assert.deepEqual(hint({subject: 'CHEM', unit: {number: '7.1'}}, subjects), {status: 'blocked', reason: 'invalid_hint'});
  }
  const duplicate = [{...chemistry, units: [...chemistry.units!, {id: 'other', title: '7. Alternative'}]}];
  assert.deepEqual(hint({subject: 'CHEM', unit: {number: 7}}, duplicate), {status: 'blocked', reason: 'ambiguous_match'});
});

test('exact source-language label matching preserves Sinhala marks and joiners; NFC handles composed/decomposed text', () => {
  const result = hint({subject: '  රසායන   විද්‍යාව ', unit: {title: 'රසායනික ගණනය'}, chapter: 'ඔක්සිකරණය සහ ඔක්සිහරණය'});
  assert.equal(result.status, 'suggestion');
  if (result.status === 'suggestion') assert.equal(result.path.chapterId, 'sinhala-redox');
  assert.deepEqual(hint({subject: 'රසායන විදයාව', chapter: 'ඔක්සිකරණය සහ ඔක්සිහරණය'}),
    {status: 'blocked', reason: 'no_match'});
  assert.equal(hint({subject: 'CHEM', chapter: 'Cafe\u0301 BONDS'}).status, 'suggestion');
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'Cafe BONDS'}), {status: 'blocked', reason: 'no_match'});
});

test('legacy orphan, generated default, missing units and duplicate stable IDs all fail closed', () => {
  const orphan = {...chemistry, chapters: [{id: 'intro-redox', title: 'Introduction'}]};
  assert.deepEqual(pick(path, [orphan]), {status: 'blocked', reason: 'destination_unavailable'});
  assert.deepEqual(hint({subject: 'CHEM', chapter: 'Introduction'}, [orphan]), {status: 'blocked', reason: 'unsupported_hierarchy'});
  const synthetic = {...chemistry, units: [{id: 'unit-default-chem', title: 'General'}], chapters: [
    {id: 'legacy', unitId: 'unit-default-chem', title: 'Core'},
  ]};
  assert.deepEqual(pick({subjectId: 'chem', unitId: 'unit-default-chem', chapterId: 'legacy'}, [synthetic]),
    {status: 'blocked', reason: 'unsupported_hierarchy'});
  assert.notEqual(hint({subject: 'CHEM', chapter: 'Core'}, [synthetic]).status, 'suggestion');
  const duplicates = [
    [null as unknown as PdfStudyNoteSyllabusSubject],
    [chemistry, {...physics, id: 'chem'}],
    [{...chemistry, units: [...chemistry.units!, {...chemistry.units![0]}]}],
    [{...chemistry, chapters: [...chemistry.chapters, {...chemistry.chapters[0], archived: true}]}],
    [{...chemistry, units: undefined}],
  ];
  for (const catalogue of duplicates) {
    assert.deepEqual(pick(path, catalogue), {status: 'blocked', reason: 'unsupported_hierarchy'});
  }
});

test('save revalidates deletions, moves, archive status, run changes and local user selection changes', () => {
  const selection = {...path};
  const mutableScope = {...scope};
  const result = resolve(all, mutableScope, {kind: 'explicit', path: selection});
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') return;
  const {binding} = result;
  assert.ok(Object.isFrozen(binding) && Object.isFrozen(binding.path) && Object.isFrozen(binding.scope));
  for (const newScope of [{...scope, workspaceId: 'elsewhere'}, {...scope, runId: 'again'}, {...scope, subjectId: undefined}]) {
    assert.deepEqual(revalidate(all, newScope, path, binding), {status: 'blocked', reason: 'scope_changed'});
  }
  for (const current of [undefined, unitPath, {...path, chapterId: 'sinhala-redox'}]) {
    assert.deepEqual(revalidate(all, scope, current, binding), {status: 'blocked', reason: 'selection_changed'});
  }
  const stale = [
    [],
    [physics],
    [{...chemistry, archived: true}],
    [{...chemistry, units: chemistry.units!.filter(unit => unit.id !== path.unitId)}],
    [{...chemistry, units: chemistry.units!.map(unit => unit.id === path.unitId ? {...unit, archived: true} : unit)}],
    [{...chemistry, chapters: chemistry.chapters.filter(ch => ch.id !== path.chapterId)}],
    [{...chemistry, chapters: chemistry.chapters.map(ch => ch.id === path.chapterId ? {...ch, archived: true} : ch)}],
    [{...chemistry, chapters: chemistry.chapters.map(ch => ch.id === path.chapterId ? {...ch, unitId: 'structure'} : ch)}],
  ];
  for (const catalogue of stale) {
    assert.deepEqual(revalidate(catalogue, scope, path, binding), {status: 'blocked', reason: 'destination_unavailable'});
  }
  selection.unitId = 'structure';
  mutableScope.runId = 'mutated';
  assert.equal(revalidate(all, scope, path, binding).status, 'ready');
  assert.deepEqual(revalidate(all, scope, path, {...binding}), {status: 'blocked', reason: 'invalid_selection'});
});

test('reorder or rename does not change an explicit ID binding and display is updated', () => {
  const result = pick();
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') return;
  const renamed = {...chemistry, units: [...chemistry.units!].reverse().map(u => u.id === path.unitId ? {...u, title: 'Updated'} : u)};
  const current = revalidate([renamed], scope, path, result.binding);
  assert.equal(current.status, 'ready');
  if (current.status === 'ready') assert.equal(current.display.unit, 'Updated');
});

test('verified displayed unit numbers take precedence over source titles, but missing metadata never implies an index', () => {
  const catalogue = [{...chemistry, units: chemistry.units!.map(unit =>
    unit.id === 'redox' ? {...unit, displayedNumber: 11} : unit)}];
  const result = hint({subject: 'CHEM', unit: {number: '11'}}, catalogue);
  assert.equal(result.status, 'suggestion');
  if (result.status === 'suggestion') assert.deepEqual(result.path, unitPath);
  assert.deepEqual(hint({subject: 'CHEM', unit: {number: 7}}, catalogue), {status: 'blocked', reason: 'no_match'});
  assert.deepEqual(hint({subject: 'CHEM', unit: {number: 3}}, catalogue), {status: 'blocked', reason: 'no_match'});
});
