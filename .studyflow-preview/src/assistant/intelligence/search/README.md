# Permitted passage search · P06

Call search with a trusted startTurn gate, createLibrary instance, authorized
PageKeys and current query. Resolve only current, individually permitted keys.
The notes gate and profile check run before library access. The resolver must
also check origin, crop, revision and any file-specific exclusions. Supply only
keys permitted for **local candidate search**. A hit grants no dispatch rights.
Recheck the gate before displaying results. After explicit selection build
a fresh turn with the selected refs and library.bind, then review the payload.

Render pins separately. Suggestions are up to three whole library passages
with original UTF-8 ranges, labels and crop keys. Keep them unselected. If
manual is true offer the permitted page list, a crop or transcription for
missing entries and explicit pinning. Never substitute a nearby page. An
empty suggestion list leaves pins intact. Discard results on gate failure.

The default exact method counts distinct matching tokens. bm25 uses SQLite
FTS5 on a fresh disposable memory connection supplied by the host. aliases
also maps the small development vocabulary in index.ts on both sides.
The index sees only resolved, unpinned text. The encoded token stream preserves
case distinctions such as Co and CO and NFC Sinhala marks without relying on
SQLite token folding. Encoding is reversible and provides no confidentiality.
Close the connection after each query. Without a working adapter, fallback
reports lexical scoring with the requested vocabulary. No Node import, disk
index or new IPC command is required by the runtime module.

Equal scores use document ID, revision, page index and extraction as a stable
lexical tie break. Numeric terms, simple quantity pairs, short capitalized
symbols and listed negations constrain matches. This conservative filter can
reject useful premises (including a proposed number absent from the text).
It cannot verify authority, negation scope, units or complete derivations.
A partial lexical hit must never be treated as an answer.

## Reproduction

Node 24 with the locked preview dependencies installed. From repository root:

```sh
d=.studyflow-preview/src/assistant/intelligence/search
node --test "$d/search.test.mjs"
node "$d/compare.mjs"
```

The comparison uses node:sqlite in memory, the P05 adapter, a synthetic P04
gate and P02's pip-synthetic-v1 evaluator. Missing FTS5 fails the comparison
instead of silently measuring lexical fallback. Each cell below is mean recall
at 1 / at 3, complete citations, positive queries with no match, unsupported
queries with hits. All 15 rotations gave identical aggregate values. Rotations
are not independent trials. Exact and BM25 tied on these metrics.

| Split and language | Exact | BM25 | BM25 with aliases |
|---|---|---|---|
| Dev English | .444/.667, 2,1,1 | .444/.667, 2,1,1 | .778/1, 3,0,1 |
| Dev Sinhala | .333/.667, 2,1,0 | .333/.667, 2,1,0 | .778/1, 3,0,0 |
| Dev Singlish | .111/.667, 2,1,1 | .111/.667, 2,1,1 | .778/1, 3,0,1 |
| Held English | .800/.800, 4,1,0 | .800/.800, 4,1,0 | .800/.800, 4,1,0 |
| Held Sinhala | .400/.400, 2,3,0 | .400/.400, 2,3,0 | .400/.400, 2,3,0 |
| Held Singlish | .600/.800, 4,1,0 | .600/.800, 4,1,0 | .600/.800, 4,1,0 |

Each language has three positive and two unsupported development queries,
then five positive and one unsupported held query. The missing law still
allows partial cart matches in English and Singlish. The held rate question
includes 0.15 absent from the source. Sinhala graph queries lack matching
vocabulary. Development alias gains did not transfer. Keep exact as the
portable default pending independent data and desktop measurements.
