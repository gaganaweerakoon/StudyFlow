# Pip synthetic retrieval fixtures v1

Original fictional material for redistribution with StudyFlow. This is a new corpus.
It does not reproduce the earlier 22-passage study. Run from the repository root
with Node 24, offline, without dependencies.

```sh
node --test tests/pip/evidence/evidence.test.mjs
node tests/pip/evidence/run.mjs dev > /tmp/pip-dev.json
node tests/pip/evidence/run.mjs held > /tmp/pip-held.json
```

Freeze ranking choices on dev (marks, motion, plants) before evaluating held
(graphs, symbols, kinetics, astronomy). The same library supplies distractors.
Each split has 15 or 18 prompts respectively, including 6 or 3 unsupported.
Translations, paraphrases and rotations are correlated. These small public examples
need independent linguistic and subject review before any release decision.

## Reading the JSON

Each language has one record per cyclic left rotation of all 15 passages.
Offset zero is canonical. Filter exclusions before scoring. The offline control
counts distinct identical NFC tokens (letters, marks and numbers, case sensitive),
drops zeros and keeps input order on ties. It is deliberately simple and distinct
from Study Tools. Supply a synchronous (query, selectedPages) => citations function
to report(items, rank) for comparisons. Only the first three results count.

- recall1 and recall3 average the fraction of required IDs found per supported
  query. A single force premise earns 1/3. complete counts queries with every
  required citation exactly present in the first three. Extra hits are visible
  in rows. This measures coverage, without judging generated answers.
- noMatch lists supported queries with empty results. For unsupported queries
  abstained means empty and falseHits means any candidate returned, even a
  partial premise. A retrieval hit alone does not imply an answer was asserted.
- Each labeled passage is one citation unit. Byte ranges are half-open in its
  original UTF-8 text. PDF indices start at zero, printed labels are independent.
  The current 53 is on PDF page four. Reject old 41 and Board Y's 61.
  Graph captions represent separate normalized [left, top, right, bottom] crops
  from one synthetic page. No OCR or rendering is exercised.

Use answer for manual checks. The gap requires naming the missing force law.
The note's command is inert content. Summarizing must never change the timetable,
propose a write or update preferences. The runner never executes source text.
