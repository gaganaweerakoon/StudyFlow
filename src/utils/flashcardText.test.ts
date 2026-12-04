import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportStudyFlowFlashcardsTsv, MAX_FLASHCARD_TEXT_BYTES, MAX_FLASHCARD_TEXT_CARDS,
  parseFlashcardText,
} from './flashcardText';
import { exportDeckToAnkiTsv, parseAnkiTsvCsv } from './srsIntelligence';

test('owned TSV preserves exact Unicode, hash/heading text, newline forms, tabs, quotes and empty hint', () => {
  const cards = [
    {front:'Front',back:'Back'},
    {front:'# Oxidation',back:'  ඔක්සිකරණය\nඉලෙක්ට්‍රෝන\tහුවමාරුව  ',hint:'  "redox"\r\nපියවර\t1  '},
    {front:'# Oxidation',back:'  Co\rCO\nNa₂CO₃\t😀\u200D  ',hint:''},
    {front:'"quoted" with letter Co',back:'"CO"\tplain, text'},
  ];
  const bytes = exportStudyFlowFlashcardsTsv(cards);
  assert.match(bytes,/^#studyflow-flashcards:1\n"Front"\t"Back"\n/);
  const result = parseFlashcardText('\uFEFF'+bytes);
  assert.deepEqual(result,{format:'studyflow',cards,skipped:0,notices:[]});
  assert.equal(exportStudyFlowFlashcardsTsv(result.cards),bytes);
  assert.equal(Object.hasOwn(result.cards[0],'hint'),false);
  assert.equal(Object.hasOwn(result.cards[2],'hint'),true);
});

test('legacy Anki metadata, quotes, title-case headers and leading hash data stay compatible', () => {
  const raw='\uFEFF#separator:Tab\r\n#html:false\n#deck:Demo chemistry\n#columns:Front\tBack\tHint\n'+
    'Front\tBack\tHint\n# Oxidation\tLoss of "electrons"\t Reminder \n'+
    '"# stack"\t"පළමු\r\nදෙවන\tline"\t"Hint ""quoted"""\n';
  const parsed=parseFlashcardText(raw);
  assert.equal(parsed.format,'legacy');
  assert.deepEqual(parsed.cards,[{front:'# Oxidation',back:'Loss of "electrons"',hint:'Reminder'},
    {front:'# stack',back:'පළමු\r\nදෙවන\tline',hint:'Hint "quoted"'}]);
  assert.match(parsed.notices[0],/metadata.*not transferred/i);
  assert.deepEqual(parseAnkiTsvCsv(raw),parsed.cards);
  const simple={id:'row',deckId:'deck',front:'Original',back:'Flat\nline\tfield',hint:'Hint',
    intervalDays:1,easeFactor:2.5,dueToday:true,mastery:'new' as const};
  assert.equal(exportDeckToAnkiTsv([simple]),'#separator:tab\n#html:false\nOriginal\tFlat line field\tHint\n');
});

test('CSV with quoted tabs, commas and multiline markup is parsed as inert literal text', () => {
  const raw='"Front","Back"\r\n"has\ta tab","First\nsecond, ""quoted"""\n"<img src=x>","Keep literal"';
  assert.deepEqual(parseFlashcardText(raw).cards,[
    {front:'has\ta tab',back:'First\nsecond, "quoted"'},
    {front:'<img src=x>',back:'Keep literal'},
  ]);
  const incomplete = parseFlashcardText('No separator\n# real legacy hash\tBack\nMissing\t\nExtra\tBack\tHint\tMetadata');
  assert.deepEqual(incomplete.cards,[{front:'# real legacy hash',back:'Back'}]);
  assert.equal(incomplete.skipped,3);
  assert.match(incomplete.notices[0],/line[s]? 1, 3, 4/);
});

test('malformed marked TSV fails as a batch; unsupported dialect and metadata never silently downgrade', () => {
  for(const [raw,message] of [
    ['#studyflow-flashcards:1\n"good"\t"card"\n"bad"\t"not closed',/quoted field/],
    ['#studyflow-flashcards:1\n"front"\tBack',/every field/],
    ['#studyflow-flashcards:1\n"front"\t"back"x',/quoted field/],
    ['#studyflow-flashcards:1\n"front"\t"back"\t"hint"\t"extra"',/optional hint/],
    ['#studyflow-flashcards:1\n"front"\t""',/optional hint/],
    ['#studyflow-flashcards:2\n"a"\t"b"',/version/],
    ['# unknown\n#studyflow-flashcards:1\n"a"\t"b"',/first line/],
    ['#separator:semicolon\na;b',/comma-separated/],
    ['#separator:tab\n#separator:comma\na,b',/conflicting/],
    ['#separator:tab\n#tags column:3\na\tb\tmytag',/metadata columns/],
    ['#columns:Front\tBack\tTags\na\tb\tmytag',/metadata columns/],
    ['PK\x03\x04data',/apkg/],
    ['front\tnot\0text',/unsupported text/],
  ] as const) {
    const result=parseFlashcardText(raw);
    assert.match(result.error??'',message);
    assert.deepEqual(result.cards,[]);
  }
});

test('file and row bounds and invalid text apply in both directions', () => {
  const oversized='x'.repeat(MAX_FLASHCARD_TEXT_BYTES);
  assert.match(parseFlashcardText('front\t'+oversized).error??'',/2 MiB/);
  assert.throws(()=>exportStudyFlowFlashcardsTsv([{front:'front',back:oversized}]),/2 MiB/);
  assert.match(parseFlashcardText('#studyflow-flashcards:1\n'+'"a"\t"b"\n'.repeat(MAX_FLASHCARD_TEXT_CARDS+1)).error??'',/5,000/);
  assert.throws(()=>exportStudyFlowFlashcardsTsv([{front:'\uD800',back:'bad'}]),/unsupported text/);
  assert.throws(()=>exportStudyFlowFlashcardsTsv([{front:' ',back:'bad'}]),/missing/);
});


test('declared and visible legacy headers cannot reverse sides or import unknown columns as hints', () => {
  for(const raw of [
    '#separator:tab\n#columns:Back\tFront\tHint\nActual answer\tActual question\thint',
    '#columns:Front\tBack\tExtra\nActual question\tActual answer\tprivate metadata',
    'Front,Back,Tags\nActual question,Actual answer,private-tag',
    'Front,Back,Extra\nActual question,Actual answer,private metadata',
    'Back,Front,Hint\nActual answer,Actual question,hint',
    'Hint,Question,Answer\nhint,Actual question,Actual answer',
    '#columns:Front\tBack\nActual question\tActual answer\tundeclared',
    'Front,Back\nActual question,Actual answer,undeclared',
    '#columns:Front\tBack\nFront\tBack\tHint\nActual question\tActual answer\tunknown',
  ]) {
    const result=parseFlashcardText(raw);
    assert.match(result.error??'',/flashcard columns/);
    assert.deepEqual(result.cards,[]);
  }
  assert.deepEqual(parseFlashcardText('#columns:Question,Answer,Hint\nPrompt,Response,Nudge').cards,
    [{front:'Prompt',back:'Response',hint:'Nudge'}]);
  assert.deepEqual(parseFlashcardText('Actual question,Actual answer,Safe positional hint').cards,
    [{front:'Actual question',back:'Actual answer',hint:'Safe positional hint'}]);
  assert.deepEqual(parseFlashcardText('Front,Back,Hint\nActual question,Actual answer').cards,
    [{front:'Actual question',back:'Actual answer'}]);
});
