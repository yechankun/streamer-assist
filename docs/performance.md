# Performance measurements

[한국어](performance.ko.md) · [Development](development.md)

The current `npm run benchmark:broadcast -- --name verify` runs with one 1280 × 800 app window. The measurements from 2026-12-13 below include cases with two windows.

## Memory use — 2026-12-13

The starting build already included the audience-window work below. Each column reports the median of three fresh profiles per workload. Values are summed Windows private commit in MiB for all app processes at the end of each phase. Physical residency and transient peaks can differ.

| Phase | Before | Default | Low memory |
| --- | ---: | ---: | ---: |
| Home | 214.50 | 224.17 | 146.33 |
| Standby with output | 254.73 | 258.66 | 178.11 |
| 200 entrants, both windows | 369.24 | 352.96 | 216.49 |
| 100 votes, both windows | 380.65 | 362.79 | 238.14 |
| 4,000 entrants, operator only | 385.15 | 323.04 | 201.07 |
| 4,000 entrants, both windows | 447.29 | 374.97 | 229.13 |
| 2,000 votes, both windows | 436.52 | 386.18 | 260.50 |
| Draw animation | 469.91 | 407.05 | 268.02 |
| After celebration | 541.29 | 506.65 | 346.49 |
| 2,000 votes with recording | 576.84 | 555.58 | 342.88 |

The smaller workload starts with 100 entrants, adds 100 and then collects 100 votes, delivering 25 messages per second for four seconds in each phase. The larger workload follows the 500 messages per second scenario below. The engine and both windows agreed on all four totals. With recording enabled the archive contained 2,000 messages and the ingress queue was empty.

The default keeps hardware acceleration enabled. V8 favors smaller heaps. Large checkpoints encode Base64 in 96 KiB blocks and hash the parent file in 64 KiB blocks, retaining the file format and sync boundary.

The memory-saving switch under Settings → General → App behavior persists across launches. Fully quit the app including the tray and reopen it to apply a change. Run `npm start -- --low-memory` from the development directory to disable hardware acceleration for one launch. In column order, draw CPU was 3.66% → 3.95% → 7.98%. Per window, four draws before and after and two in low-memory mode yielded 228–240 → 205–236 → 36–43 animation callbacks per second during the celebration. Displayed frame rate was not measured. Prefer the default for smooth motion.

Run `npm run benchmark:broadcast -- --name normal` with a distinct name per run. Add `--low-memory` for software compositing and `--small` for the 200-entrant workload.

## Audience window and live chat — 2026-12-13

Each column shows medians from three runs on the same PC. Both development builds included the audience window. These measurements cover the optimization pass and do not predict throughput on a particular stream or compare against a Store release.

| Phase | App CPU as a share of machine capacity, before → after | Private commit, before → after (MiB) |
|---|---:|---:|
| Home, operator only | 0.08% → 0.09% | 220.39 → 220.84 |
| Audience window on standby | 0.39% → 0.13% | 253.79 → 256.81 |
| Add 2,000 entrants, operator only | 2.85% → 1.11% | 370.69 → 385.21 |
| Add 2,000 entrants, both windows | 3.60% → 1.19% | 452.85 → 439.38 |
| Repeat messages from existing entrants | 1.09% → 0.81% | 446.78 → 412.35 |
| 2,000 votes, both windows | 9.97% → 2.19% | 500.97 → 444.06 |
| Ordinary chat during the poll | 1.05% → 0.74% | 494.07 → 431.08 |

With the first roster page already full, each window fetched 0 additional rows during appends, down from 4,200. Name and eligibility edits still invalidate the page. Layout counts during voting fell from 1,001 to 40 in the operator window and from 1,002 to 34 in the audience window. Participation inputs still go to the encrypted journal before processing. The queue groups state checkpoints for up to 250 ms or 20 receipt files and saves immediately when draining.

Additional post-change measurements showed 3.59% CPU during the first 2.5 seconds of a 4,000-person draw, 0.20% while the character idled after the celebration and 3.28% while voting with recording enabled. With recording both on and off, the engine and both windows agreed on 500 votes for each of four options. The recorded run also verified 2,000 archived messages and an empty receipt queue.

A separate check ran six consecutive draws from a roster of 2,000 people. With the winner dialog still open after each celebration, the number of effect canvases left in the two windows fell from four to zero. In 15 close and reopen cycles, each close left one window and one WebContents instance. This checks window and canvas cleanup. It does not measure when the graphics driver releases memory.

In v0.4.15 the command `npm run benchmark:broadcast -- --name verify` wrote `release/broadcast-performance-verify.json`. The test used Windows, 16 logical processors and Electron 41.10.7. It kept the 1280×800 operator and 1280×720 audience windows active at zero opacity in a temporary profile, without network traffic or OBS. Idle samples lasted 6.8 seconds. Each load sent 80 batches of 25 messages at 50 ms intervals and included at least 350 ms after draining. CPU sums all app processes and divides CPU time by wall time and processor count. Memory is the sum of private committed bytes at the end of each phase. Phases ran in table order without forced garbage collection.

## Late nickname observation index — 2026-12-03

A Node.js 24 synthetic run wrote 20,000 name observations for one viewer and inserted another 1,000 at earlier event times in a separate SQLite file. It took 207ms and matched the independent full-history result of 20,999 transitions. Neighbor lookups use the composite primary-key range; SQLite's page cache is configured to 512KiB. The disk observation index grows with retained records. The file and WAL contained no synthetic plaintext nickname strings. This measures name HMACs, indexing and commit only; it excludes encrypted originals, rendering and platform delivery. Reproduce with `release/bug-fix-participant-history-benchmark.cjs`; its `.log` records the result.

## Additional processing optimizations — 2026-10-08

Compared with `84aa93f`, FIFO ring queues replace repeated oldest-entry searches in message ID and profile caches. Highlight cooldowns skip calculations and evidence arrays are created only for actual markers. Ranking retains only the required top entries, preserving tie order. Pending-event counters update on admission/acknowledgement, history scrolling reuses its ID set, and burst buffers shrink even while sparse chat continues.

These are medians of three alternating runs on Ryzen 7 3700X / Node.js 22.22.2, with identical synthetic result digests. The table measures **CPU processing without disk, SQLite, platform networking or renderer work**.

| Operation | Before | After |
| --- | ---: | ---: |
| 100,000 chats / 1,000 participants | 2,862ms | 937ms |
| 100,000 chats / distinct participants | 3,567ms | 1,055ms |
| 10,000 keywords and phrases / 100 rankings | 563ms | 31ms |

A regression fixture retaining 40 recent messages after a burst shrank the reaction buffer from 65,536 to 1,024 slots while preserving time-window counts, unique participants, reactions and subsequent growth. This is buffer capacity, not a whole-app RAM reduction.

Additional five-second production Electron tests include a visible renderer, polls, raffles and encrypted archives. The 20k/s request retained 100,000 chats; the 10k/s distinct-participant request retained 50,000 chats, exact participants and votes. Final pending work, retries and reported gaps were zero. Producers run below the requested rates. End-drain time varied across runs, so CPU speedups do not imply equivalent whole-pipeline speedups. A separate baseline run missing its renderer build was excluded. The benchmark now verifies the build and renderer readiness.

Reproduce with `node scripts/benchmark-processing.cjs --baseline-revision 84aa93f`. Local reports are `release/processing-performance.json`, `release/optimization-{before,after}-{live,distinct}.json` and the distinct-participant `-repeat.json` files. Results depend on hardware, disk, messages and participant diversity; they do not guarantee complete delivery by external platforms.

## Paced chat load — 2026-10-08

These finite synthetic runs use Ryzen 7 3700X, Electron 41.10.7, a separate JSON sender, the visible production renderer, active number voting and raffle collection, and Windows DPAPI-protected AES archives. External platform networking is excluded. The paced sender runs below its requested rate; the actual rate is reported. End-drain time is additional time after the last incoming batch.

| Mode / requested rate | Actual input | Received / archived | End drain | Loop p99 / max |
| --- | ---: | ---: | ---: | ---: |
| Live archive · 10k/s, every message a new participant, 10 s | 9,563/s | 100,000 / 100,000 | 2.16 s | 14.7 / 659.0 ms |
| Live archive · 20k/s, 1,000 participants, 30 s | 19,060/s | 600,000 / 600,000 | 4.84 s | 16.9 / 79.6 ms |
| Live raw archive / deferred analysis · 20k/s, 10 s | 19,077/s | 200,000 / 200,000 | 0.54 s | 43.0 / 102.0 ms |
| Live archive · 50k/s, 10 s | 47,036/s | 500,000 / 500,000 | **103.8 s** | 14.4 / 69.9 ms |
| Live features / later replay · 50k/s, 10 s | 47,035/s | 500,000 / **0 by design** | 0.011 s | 13.6 / 16.6 ms |

The replay-mode run preserves live voting/recruitment without raw chat writes. It is not an archive-delivery test. All raw-archive rows ended with zero pending packets/retries and zero counted capture gaps. Peak private commit was approximately 338–657 MiB across these workloads, not idle RAM; populations and histories change memory use. Exact 62,000-participant counting, source-ID redelivery after cache eviction, disk failure, writer restart before/after readiness, ended-session receipt recovery, and multi-VOD chronological highlights have separate regression tests.

The initial 50k/s overload run before ingress/spill fixes saved only 78,129 of 500,000 received messages and stalled the main loop for 15.46 s. After the fixes, accepted bursts are retained and dispatch yields, but the 103.8 s drain demonstrates that this disk workload **does not sustain 50k/s indefinitely**. Live gameplay can also lag behind a disk backlog. The later 20k/s run covers only 30 seconds, and the 10k/s distinct-viewer case still shows a 659 ms worst delay. No universal rate, bounded memory under unlimited load, or recovery of messages never delivered by a platform is promised. Power/process failures can lose the volatile interval before durable admission; persistent storage failure requires intervention.

Reports: `release/chat-load-live-10000-distinct.json`, `chat-load-live-20000-queued-30s.json`, `chat-load-deferred-20000.json`, `chat-load-live-50000-queued-fixed.json`, and `chat-load-replay-50000.json`. The 50k raw row uses the smaller receipt-drain batch measured at that time; subsequent bulk-drain changes are not silently substituted into that result. See [capture modes and platform limits](timeline-data.md).

## Idle and tray operation — 2026-10-08

The current comparison uses the production renderer, Electron 41.10.7 and its Node.js 24.18.0 on Windows x64 with 16 logical processors. Baseline: `5ba36f0`. Each phase has two seconds of warm-up and fifteen seconds of sampling. Both versions use new empty profiles, with no live channels, AI components, personal credentials or forced garbage collection. The AI phases open Settings → AI, then hide that window. Native tests and measurements run sequentially.

| State | CPU before → after | Private commit before → after |
| --- | ---: | ---: |
| Home visible | 0.141% → 0.188% | 227.9 → 220.0 MiB |
| Home minimized | 0.045% → 0.043% | 227.8 → 218.7 MiB |
| Home in tray | 0.038% → 0.036% | 228.5 → 214.9 MiB |
| AI settings visible | 0.199% → 0.131% | 229.2 → 228.2 MiB |
| AI settings in tray | 0.118% → 0.028% | 222.2 → 219.9 MiB |

CPU is the sum of application-process cumulative CPU-time deltas, normalized by logical processor count. Memory below is application-process private bytes in MiB. Resident working-set totals can count shared pages more than once. Short idle CPU samples fluctuate; foreground CPU in this run increased even though JavaScript work decreased. These figures are workload examples, not a guarantee for every PC or a measurement of connected broadcasts.

### Private commit versus resident RAM

The table reports **private commit**, not Windows Task Manager's private resident working set. Commit is the memory commitment backed by RAM or paging; private working set counts private pages currently in RAM. Shared resident pages are additional memory and must not be counted repeatedly as if each process had its own copy. See [Microsoft's memory metrics explanation](https://blogs.windows.com/msedgedev/2021/01/13/investigate-microsoft-edge-memory-usage/).

A separate empty-profile feasibility probe on 2026-10-08 measured **92.4 MiB private resident / 220.4 MiB private commit** in the app's hidden home screen. Destroying all its windows in an isolated experiment gave **71.8 MiB private resident / 191.3 MiB private commit**; the global shortcut remained registered. This is a feasibility experiment, **not shipped tray behavior or a verified restore workflow**. The production app still hides and retains its windows/drafts. Bare Electron without any window measured **45.2 MiB private resident / 103.7 MiB private commit** on this PC. These samples use no forced working-set trimming or garbage collection, no personal profile and no connected broadcast.

The idle benchmark now additionally reports `privateResidentMiB` from Windows process counters and per-process commit/working-set totals. The resident counter is a separate endpoint sample taken after CPU timing; it is not the mean value in the historical table. Unsupported/unavailable counters report `null`. A target below 100 MiB must specify which memory metric it means. Window disposal reduces renderer memory, but production tray suspension would also require tested restoration of all drafts, windows, dialogs and in-progress operations.

The previous version built fifteen engine snapshots per phase, including hidden/minimized phases, and performed ten AI-state reads in each AI phase. The new version performed neither operation during these empty-profile sample windows. Visible AI settings with an added provider still use a ten-second status fallback; tray windows have no such UI polling.

Initial renderer JavaScript decreased from **427.53 to 334.45 kB (21.8%)** and initial CSS from **128.76 to 79.42 kB (38.3%)**. Timeline/AI chunks remain included in the package and load on demand. This reduces startup work, rather than removing features or claiming the same reduction in installer size.

Background validation uses production collection callbacks and local network-transport fixtures: **2,001 chats + 10 donations**, duplicate rejection, exact archive order, a real Windows global marker shortcut, automatic vote deadlines, no hidden snapshots, and fresh state after show/restore. Collection, transport keepalives/reconnects and broadcast detection remain app-owned. Recording keeps its one-second flush; dirty metadata keeps a five-second save interval. Unit checks cover continuous-traffic flush timing and save retry backoff. AI/tray optimizations skip UI work and keep app-owned authentication/analysis jobs running.

## Build and archive measurements — 2026-10-06

Measured locally on Windows x64 on **2026-10-06**, using Node.js 22 and Electron 41.10.7. These are measured examples, not latency guarantees or CI runner benchmarks.

| Workload | Before | After | Scope |
| --- | ---: | ---: | --- |
| Fresh renderer build | 5.350 s | 3.343 s | Same npm command; fresh type-check state. |
| Unchanged renderer build | 5.350 s | 0.436 s | npm startup plus source/output hash validation. |
| EXE + MSIX packaging | 48.663 s | 31.538 s | Renderer build excluded; prepared payload compressed concurrently. |
| Eight desktop suites at measurement time | 62.450 s | 41.657 s | Renderer build excluded; assertions retained. |
| Unit checks | — | 0.893 s | 126 checks, including cache invalidation guards. |

These figures retain the code and workload measured on that date. The current `npm run test:desktop` includes sixteen suites covering AI, tab/window layouts, common collection, text size and tray operation, and unit coverage has also grown. The timings, 126-test count and package sizes above do not measure the current build. Use the commands below to generate fresh timing reports.

The final EXE was **89,391,057 bytes** and MSIX **135,846,017 bytes**. Parallel compression retained the original compression settings and package contents; results were not produced by disabling validation or making uncompressed installers.

## Synthetic archive

24,000 messages over 24 days: encrypted fixture files decreased from **741,456 to 566,024 bytes (23.7%)**. A first-day query read **91 chunks before / 1 after**; median of five queries was **80.81 ms / 0.90 ms**.

A low-volume fixture performed 120 one-second flushes: **120 files / 46,268 bytes → 1 file / 2,032 bytes**. The writer still flushes every second and atomically extends a bounded same-day tail.

This fixture uses AES-GCM instead of Windows DPAPI. Actual encryption, storage latency, traffic patterns, directory size and operating-system caching change timings and size benefits. No personal profile or live chat was benchmarked.

## Reproduce

- `npm run benchmark:timeline` creates temporary synthetic data and removes it afterward. A clean checkout reports current results; historical comparison requires the locally retained baseline code.
- `npm run benchmark:idle` builds checked output and measures a temporary empty profile. `node scripts/benchmark-idle.cjs --sample-ms 15000 --output release/idle-performance-optimized.json` reproduces the sample duration above. `--root <baseline-checkout>` measures a separately built baseline using the same probe. Reports include per-process aggregate CPU/private memory, renderer heap/script time, snapshot builds and IPC counts; they exclude the developer profile. Local comparison reports are `release/idle-performance-baseline.json` and `release/idle-performance-optimized.json`.
- `npm run build` writes `release/renderer-build-timings.json`. Use `node scripts/build.cjs --force` for a new bundle; deleting only `.build-cache/typescript.tsbuildinfo` resets incremental type state.
- `npm run test:desktop` writes per-suite timings to `release/desktop-test-results.json`. Focused runs have a separate report. Long selections shorten the filename to the first two names, count and hash to stay within Windows limits; the JSON retains every suite name and timing.
- `npm run dist:all` writes `release/build-timings.json`. Overlapping phase durations do not sum to total wall time.
- Local comparison reports are `release/build-performance-report.json` and `release/test-performance-report.json`. Generated outputs are ignored by Git.

Cache tests verify timestamp-preserving edits, output mutation/deletion, environment/import changes and new native dependencies. A real intentional TypeScript error was also checked: publication failed, the prior checked output remained, and packaging rejected stale source.
