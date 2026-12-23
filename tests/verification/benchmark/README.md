# Independent Android performance verification

[Issue #124](https://github.com/gaganaweerakoon/StudyFlow/issues/124) proposes
2,000 ms for cold launch to interactive Home, 100 ms for navigation, and
60 FPS at 60 Hz. Record median and nearest-rank p95 alongside every timing
sample count. Report missed budgets and rows without evidence.

## Loopback Chromium comparison

Use [the mobile performance setup](../../mobile/perf/README.md) with Node
24, the locked dependencies, Chromium, and Playwright. Use a disposable
checkout of `96d02cdddd4d3898feda92068cbcac3d6a9881c0` for the
pre-optimization baseline and a separate checkout of the exact candidate.
Keep other builds and test suites stopped while measuring.

```sh
python3 tests/verification/benchmark/compare.py \
  /path/to/baseline-checkout /path/to/candidate-checkout /path/to/new-evidence-dir
```

The runner builds both standalone bundles, then runs each comparison with
the same probe sources. It serves each build on a temporary loopback port.
The probes use fresh synthetic profiles and block external requests. The
run index records revisions, tools, probe hashes and exit statuses. Separate
logs contain the measurements and assertions. Asset inventories describe
the built web bundles. The candidate-only recovery checks exercise a
Chromium renderer crash and interrupted IndexedDB upgrade. The old build
gets the existing baseline flags for PDF reads and list mounting. Each
checkout must have clean tracked files.

For a focused retest use `--probes bench pdf`. For a slow host use
`--timeout` to set the per-probe limit in seconds. `--runs` sets the
same browser reload and navigation sample count for both builds.

The 20-sample timings cover reload to actionable Home and navigation to
Tasks with empty and populated fixtures. They also cover task and draft
save on populated fixtures. PDF turns, list frame intervals, transition
timing, post-collection JS heap, render work and asset decoding are
browser data. IndexedDB puts and value lengths describe logical writes.
The renderer recovery uses a simulated bridge. Record these separately
from Android process cold start, on-device rendering and actual pairing.

## Installed comparison

Use two synthetic-only profiles per revision and tier, one empty and one
populated. Record exact fixture counts, draft length, attachment and PDF
sizes. Keep both revisions on each equivalent device/configuration with
the same WebView, refresh rate, power mode and thermal conditions. Use 20
or more runs per dataset and mode. Measure onboarding separately from
returning Home.

| Tier | Required setup |
| --- | --- |
| Constrained | 3 GB RAM configuration. Label any emulator results and record CPU allocation and acceleration. |
| Mid-range | Physical Android phone. |
| Flagship | Physical Android phone. |

For each run record the model, actual available RAM, Android and WebView
versions, refresh rate, revision, package hash, exact fixture, pairing
mode and raw measurements. Use the [existing emulator runner](../../mobile/perf/README.md)
for the offline debug emulator. Set `RUNS=20` and use a fresh emulator
profile for each revision. It logs Activity display time and host time
through ADB and CDP attachment. Keep these values separate from the
device trace to an actionable Home control. Use physical-device traces
for phone timings and battery measurements.

Build signed debug packages locally with the same SDK, build tools and
debug key. Record bytes and verify each with `apksigner verify`. The
existing `apk.py` additionally verifies web-asset parity when the
candidate's native entries are byte-identical. Record installed app,
data and cache sizes from Android Storage for both revisions at matched
fixture states.

Collect traces with the same settings for both builds:

- Record cold process start through the first actionable Home frame.
  Record each tap through the first interactive Tasks and Notes frames.
  Include save latency through durable completion and PDF page turns
  through the new rendered page. Keep the raw samples.
- Record Perfetto FrameTimeline intervals and missed deadlines at fixed
  60 Hz during long-list scroll, route changes, overlays and repeated
  taps. Record slow frames over 16.67 ms, total frames and p95. Capture
  app and WebView renderer PSS after initial launch, repeated navigation,
  the large PDF and returning Home.
- Trace idle CPU and wakeups during matched idle, active focus, paused
  focus, background and locked intervals. Check timer catch-up, alarm
  delivery and widget state on resume. Capture physical-device battery
  use over equal intervals with matched display and charging conditions.
- On the independent profile, turn off Wi-Fi and mobile data and launch
  without a PC. Verify task, draft, attachment, timer and onboarding
  against the last successful save after force-stop and renderer loss.
  Exercise upgrade, interrupted save and low storage with disposable
  data. Collect both the observed recovery screen and persisted checks.
- Repeat comparable startup, navigation, idle and saved-edit measurements
  on a trusted native Windows–Android pair. Confirm connectivity from
  both apps and document the PC build, LAN setup and polling state.
  Label paired online and paired offline runs separately.

Keep local traces, device metadata, APK hashes, raw samples, test
commands and the regression table together. If a tier or operating mode
cannot run, record the missing device or capability and the next
measurement that would cover it.
