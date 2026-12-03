# Notebook exact-readback vectors (synthetic; v1)

Run the TypeScript and Node reference checks:

```sh
node --import tsx --test tests/notes/notebookDigestVectors.test.ts
```

The shared `notebookDigestVectors.json` contains golden canonical strings and SHA-256 values, plus a synthetic baseline, prepared attempt, expected note and readback/size cases. The runner exercises the actual TypeScript `canonicalJson` and Notebook helper on an in-memory JSON round-trip port. Node's built-in crypto independently checks the digests. This is not a Rust, SQLite, Tauri, real-account or UI execution test.

## Porting the fixture to a Rust test

- Parse each `vectors[].valueJson` as **JSON text**. Numeric lexemes and object member order are deliberate. Compare the bytes of the candidate canonical UTF-8 result directly with the UTF-8 bytes of `canonicalUtf8`; then compare lowercase SHA-256 hex with `sha256`. A naïve `serde_json::to_string(Value)` implementation will not match all vectors.
- For `workspace.readBack`, create independent state per case by prepending `expectedNote` to `baseline.notes`. Apply each patch in order: `set` replaces/inserts at the path; `appendCopy` copies the selected array element to the end of its parent array; `reverseObjectKeys` reverses object-member traversal recursively without changing arrays. A parser that discards insertion order should still pass the reverse-order case; use the two standalone raw-JSON key-order vectors to exercise both byte orders. Start the storage state at the case's indicated revision and use the given attempt; don't reconstruct a draft for a restart readback check. Compare disposition and verify that failed verification never clears the pending marker or allows an ordinary snapshot overwrite.
- For `contentBoundaries`, concatenate each repeated segment exactly to keep the golden fixture small. The accepted 512 KiB case pins a digest of the whole persisted note (including content), not a digest of the body alone. These are prepare/commit checks, not restart recovery.

## Rules from the current isolated TypeScript implementation

- `makeNote` trims the **title** using JavaScript `trim()`, including the ECMAScript whitespace rules (the input here has a leading BOM and trailing NBSP). It requires a nonblank body, no NUL in the body, and at most 512 KiB of raw UTF-8 as measured by `TextEncoder`. It stores the **original body** verbatim: no trimming, CR/LF conversion, NFC/NFD normalization, or removal of ZWNJ/ZWJ. JSON quoting/escaping is separate from editing the text.
- `canonicalJsonSha256` hashes canonical compact UTF-8 JSON, **not the original JSON file bytes**. Object keys use JavaScript default sort (UTF-16 code units; numeric-looking keys are sorted lexically too). Array order is preserved. Scalars use `JSON.stringify` semantics for JS numbers/strings, including the distinction between escaped lone surrogates and replacement characters. JSON values are what this fixture tests; do not silently normalize/hide values without an explicit compatibility decision.
- One pending attempt expects exactly `expectedRevision + 1` on disk, the deterministic `notebook-import-${operationId}` ID once, the exact note digest, and exactly the selected chapter link under the selected active subject/unit/chapter IDs. Duplicate display titles are fine; duplicate destination IDs are not. The note-removed snapshot must hash to `baselineHash`. Equality of title/type alone is never write verification.

Rust parity remains **unverified**. The UTF-16 versus Rust string ordering, ECMAScript number parse/rendering, JS whitespace and unusual JSON Unicode edge cases are intentional: standard `serde_json` strings, key order and number formatting cannot be presumed compatible. In particular a lone surrogate JSON escape is accepted by JS and can be rejected by a Rust Unicode-scalar parser; the native contract must explicitly handle/reject that input without overwriting data or pretending parity. Don't enable a Rust writer until the supported byte-for-byte contract is checked with the actual Rust implementation and the rejected domain fails closed. No toolchain or production adapter was installed/used for this fixture.
