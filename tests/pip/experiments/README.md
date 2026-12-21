# Optional retrieval and OCR evaluation · #89

**Keep both packs off.** Fusion improved top-three coverage in Sinhala but
suggested passages for every unsupported translation. An OCR transcription
can erase the difference between a power and an ordinary number. Keep the
original crop available for inspection and require explicit confirmation of
direction, exponent and units. Leave uncertain evidence missing. Nothing
here changes application routing or installs a pack.

## Method and results

Measured against aa7957a using Node 24.22.3 on a shared Linux x64 host.
Use #83 alias BM25 with SQLite FTS5 on #79 nonblank passages plus two dose
distractors (16 passages). Compare local quantized multilingual E5 with
query and passage prefixes, single-input mean pooling, L2 normalization
and cosine similarity. RRF sums 1/(60 + one-based rank) over each top three.
Ties use fixture ID. Dense and fusion have no confidence threshold and
can bypass lexical symbol protections. Never use these rankings as grants.

Held split counts are hits at one / hits at three out of five positive
questions per language. The last column counts unsupported queries with
suggestions out of one per language.

| Method | English | Sinhala | Singlish | Unsupported EN / SI / Singlish |
|---|---|---|---|---|
| Lexical | 4 / 4 | 2 / 2 | 3 / 4 | 0 / 0 / 0 |
| Dense | 4 / 5 | 1 / 4 | 1 / 4 | 1 / 1 / 1 |
| Fusion | 5 / 5 | 2 / 4 | 3 / 4 | 1 / 1 / 1 |

Lexical returned no hits for reaction rates in all languages and both
Sinhala graph directions. Dense and fusion missed the rising Sinhala graph
and Singlish rate at three. Both always returned candidates. Ideal manual
confirmation filters only the displayed three against the answer key.
Its top-one counts equal each top-three column and it rejects all unsupported
suggestions. This is an upper bound with zero human participants.

Count four held families (graphs, symbols, kinetics, astronomy), three
positive and one unsupported. Translations and paired questions are
correlated. No independent external validation set or release inference.
The separate exponent family adds two questions per language. Every
language scored 1 / 2 lexical, 2 / 2 dense and 1 / 2 fusion out of two.
Do not infer numerical correctness from a retrieval hit.

## Resource observations

One repeat with identical rankings gave the following timings. Shared host
load varied considerably. These are process measurements, not device budgets.

* Lexical first query 21.34 ms after imports, remaining 23 median 4.34 ms
  and nearest-rank p95 9.63 ms, peak 63,796 KiB RSS. Each call rebuilds FTS.
* Dense Python child from imports through indexing 16.82 s, 24 queries
  median 77.86 ms and interpolated p95 293.80 ms, peak 569,780 KiB RSS,
  19.97 CPU seconds including indexing. The earlier run took 8.23 s to
  index and 9.24 ms median. Vectors occupied 24,576 bytes in memory.
  Model and tokenizer payloads total 135,390,915 bytes before transport
  overhead. Temporary Python dependency directory occupied 64,151,061 bytes.
* Tesseract 5.5.0 with installed English fast data (4,113,088 bytes,
  no new download) used up to 27,252 KiB child RSS. Fresh processes read
  10⁻³ mg as 10-3 mg in 4.21 s and 10³ mg as 103 mg in 3.18 s.
  Rising and falling synthetic plots both yielded only “velocity” in
  5.48 and 5.42 s. Four generated images, two paired families. No Sinhala
  OCR data installed. These probes do not test handwritten or real scans.
* Energy unavailable. No powercap or battery counters exposed on this host.
  CPU time cannot establish joules. Before enablement measure matched idle
  and active intervals with a calibrated target-device meter, subtract idle
  energy and divide by completed queries. Repeat cold and warm runs.

## License review and reproduction

The [upstream card](https://huggingface.co/intfloat/multilingual-e5-small)
declares MIT. The [ONNX conversion](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78)
references upstream without independently confirming all redistribution
terms. Verify tokenizer, conversion and runtime notices before distribution.
Local Tesseract and tessdata_fast English package notices specify Apache-2.0.
DejaVu Sans uses the Bitstream Vera license with public domain additions.
No weights, fonts, binaries or generated images are committed.

From repo root with locked preview dependencies, run the default offline check.

```sh
node --test tests/pip/experiments/compare.test.mjs
node tests/pip/experiments/compare.mjs
```

For a disposable local evaluation only, place the conversion's
onnx/model_quantized.onnx and tokenizer.json together in a directory.
Verify SHA-256 in that order.

```
f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193
0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39
```

Use Python 3.12, numpy 2.3.5, onnxruntime 1.22.1, tokenizers 0.21.4,
Pillow 13.0.0 and local Tesseract with DejaVu Sans. No model hub client,
scan upload or automatic download is used by these commands.

```sh
export OMP_THREAD_LIMIT=1 OPENBLAS_NUM_THREADS=1
node tests/pip/experiments/compare.mjs /path/to/pack
python tests/pip/experiments/measure.py --ocr
```

After exit remove the disposable pack and isolated Python environment.
Rerunning with the removed path produced identical lexical scores and no
dense or fusion output. No index or application setting survives exit.
A corrupt installed pack fails the evaluation explicitly. OCR failures
stop the probe locally. System Tesseract remains untouched.
