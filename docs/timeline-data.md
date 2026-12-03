# Timeline data and analysis

[한국어](timeline-data.ko.md)

Connected CHZZK, YouTube and Twitch channels are checked for live broadcasts. With automatic recording enabled, any confirmed live broadcast starts a session; a session that has observed live sources ends only when every recording target is confirmed offline. Request/authentication errors remain unknown. Manually stopping blocks restart of that same live broadcast until it ends or automatic recording is explicitly re-enabled. That stopped broadcast also stays out of a later automatic session's sources, start time, viewer total and original chat archive. Its audience tools remain available, and a genuinely new broadcast can join recording.

Platform results are applied as they arrive, so another platform's slow lookup does not delay a confirmed broadcast's recording start. Manual-stop suppression uses the saved broadcast source ID, and clearing that suppression on an observed end is checkpointed in encrypted metadata. A valid YouTube actual end time becomes the session's `endedAt` in storage and JSON/JSONL exports. Multiple contributing sources use their latest end boundary; sources without an actual end use their offline observation time. Restarting an unfinished session checks its saved YouTube video ID for the original broadcast's end state.

Disabling automatic detection leaves the current automatic session available but excludes a successor broadcast ID's sources, viewer counts and originals from it. Polls and raffles independently process those new chats. Re-enabling detection serializes reconciliation of the monitor's canonical state before another lookup can overwrite a known end or successor.

The final all-offline response ends recording without inventing a zero-viewer observation. Actual live zero counts remain valid, and an ended platform still contributes zero while another platform keeps the recording open.

Participation clock translation does not treat a sampling difference below one millisecond as a wall-clock correction for integer-millisecond originals. Messages at the opening millisecond count, while pre-opening messages remain excluded. Original timestamps stay intact, as do existing clock-correction and per-round deadline rules.

The shared timeline uses the earliest platform start time available at detection. If no start time is available, detection time is used. Recording coverage starts when the desktop app begins collecting: missing earlier messages are not reconstructed. In live-archive modes, YouTube's initial available history is archived with a historical flag and excluded from voting and burst detection.

## Local archive

The main encrypted record file holds session metadata, markers, counts and an installation-specific secret for stable viewer keys. New `SAT3` chat batches use AES-256-GCM with a per-profile key protected by Windows DPAPI. Compression, chunk writes, participant/source-ID indexes and detailed analysis run outside the main thread. Participant profiles in SQLite indexes are encrypted blobs; indexes retain salted viewer keys, counts, platform identifiers and name-observation timestamps, record sequences and actor-scoped HMACs. Name-observation indexes contain no plaintext nicknames. Legacy DPAPI/Base64 batches are converted on first use on the same Windows profile. YouTube originals follow the versioned 30-day retention policy. Other platforms' originals remain until explicit deletion; exports remain user-managed.

Ordinary chats that leave raffle membership and counts unchanged do not rewrite the full roster. `records-observations.sqlite` stores only changed account-observation times, latest unrecorded chats and participation clocks in AES-256-GCM blobs. Account indexes use HMACs, with no plaintext names, account IDs or chat bodies. The encryption key belongs to the DPAPI-protected full checkpoint. Recovery receipts are removed only after the matching transaction commits.

Changes to membership, names, rules or votes fold these updates into the full checkpoint, rotate its key and retire the old journal. Restart applies only updates belonging to that checkpoint; restoring an older journal cannot roll back newer state. Full/date deletion and YouTube revocation/retention also cover the journal and temporary files. A damaged journal preserves the valid full checkpoint rather than replacing it with empty history. Live dialog message streams remain transient.

If replacing the full record file fails, startup can recover a completed encrypted temporary checkpoint. Only the newest changes matching the current checkpoint and installation are eligible; an interrupted later write preserves the previous complete copy. Prepared transitions rejected by a failed save, such as stopping a recording or deleting history, are not executed on restart. Older temporary formats contribute only manual markers for the same session, without importing titles, votes or stop state. A primary file that remains locked keeps the recovered changes available for the next save attempt. Changes lost before a complete temporary write cannot be guaranteed recoverable.

Receipt files that cannot be decrypted or interpreted are preserved unchanged in separate recovery folders while healthy receipts and new chats continue processing. The existing storage status reports their file count; they do not make recording stop or app quit wait indefinitely. Unreadable contents are never turned into invented messages or votes. Repaired files rejoin their original recording on the next launch and cannot add votes to an already closed round. Full history deletion includes isolated files. Targeted platform/date deletion does not report completion when unreadable bytes prevent identifying their scope. File-access and path failures remain retryable errors rather than being classified as corrupt data.

## Capture modes

Choose **Settings → Broadcast recording**. A change applies to the next manual or automatically detected session; an active session keeps its chosen policy.

| Mode | During the broadcast | After the broadcast |
| --- | --- | --- |
| Live archive and analysis | Raw chat/donations, gameplay, viewer samples and markers. Incremental reaction windows; detailed statistics are calculated on demand in an analysis worker. | Archived records remain available for analysis. |
| Live raw archive, later analysis | Preserve original chat/donation records and basic counts. Full reaction/statistical analysis is deferred. | Calculate statistics/highlights manually or with the automatic-analysis preference. |
| Live features, later replay collection | No live Twitch/CHZZK raw archive is created. Encrypted participation recovery receipts are removed after their applied state is committed. YouTube official API live originals are retained. Polls, raffles, donation votes, roulette, markers and viewer samples continue. | Collect available Twitch/CHZZK VOD chat. Analyze YouTube's stored live originals after the broadcast. |

Analyzing saved records while replay collection is waiting preserves the original collection deadline. Analysis failure, cancellation and restart during analysis preserve the collection's waiting or paused state. If both the recording and video have explicit broadcast IDs, a different ID is not matched merely because its start time is close.

Replay discovery isolates platform failures. Usable matches can still be collected while the failed platform is identified; automatic collection also retains discovery warnings in the encrypted job. Failed lookups with no usable matches remain errors. Discovery merges with manual additions, corrected origins and removals made during the request. Responses from a previous broadcast, superseded search or departed view cannot change the current selection.

Recordings without a searchable CHZZK/Twitch channel do not reserve automatic replay lookups. Older empty reservations stop after restart and request a manual video URL; configured analysis of saved originals still runs. A disconnected Twitch account does not block CHZZK discovery or collection. When the scheduler or another window changes the job's video list, the displayed list follows the actual job instead of an older manual-selection draft. Unsubmitted time corrections for the same video and subsequent deliberate list edits remain available.

Start IPC succeeds after inventory validation and an encrypted initial job save. A concurrent resume is rejected to its caller. Pausing during the final page save retains originals and the continuation cursor without starting analysis. The encrypted job retains `requestsPerSecond` for reserved retries and restarts. App-managed HTTP video lists, CHZZK details and chat share a monotonic-clock request interval; the separate Twitch downloader's internal requests are excluded.

HTTP headers and complete JSON body reads share one retry boundary, with at most five attempts on the same page and cancellable waits. Only CHZZK video-detail/chat 404 is classified as potentially not ready for the existing 24-hour scheduling window; 403 and older-video 404 remain failures. Twitch row counts are progress rather than a cutoff for the next downloaded file. The whole file is streamed in batches of 200 and deduplicated against encrypted message-ID indexes. An explicit import revalidates legacy completed sources once under the new scan version.

Retryable HTTP errors support both seconds and HTTP dates in [`Retry-After`](https://www.rfc-editor.org/rfc/rfc9110.html#name-retry-after). An available response `Date` supplies the server clock reference. During the app run, per-origin deadlines use a monotonic clock and survive pause/resume and collection-speed changes. Valid waits longer than thirty seconds are not shortened; other origins remain independently usable. Collection progress shows the server wait time, and cancellation works during that wait.

Collection status separates stored **chat** and **donation** originals. Opening an older job without separate counters calculates them from its originals. A CHZZK message without a native ID is not duplicated merely because extras change between object/string representations or cosmetic metadata changes. Hidden messages are excluded. A visible message lacking both absolute time and video position fails the page without advancing its cursor; a valid absolute time is sufficient even without a video position.

An explicit collection revalidates older completed CHZZK sources once. Only confirmed legacy IDs for duplicates or hidden originals are repaired, along with affected participant observations. The canonical original is saved before a recoverable encrypted repair intent, allowing interrupted cleanup to finish after restart. Other sources and date-deletion barriers remain intact. Unknown legacy hidden rows whose identities are no longer available are not guessed or promised to be recoverable.

The pinned [TwitchDownloader 1.56.5 `bits_spent` implementation](https://github.com/lay295/TwitchDownloader/blob/1.56.5/TwitchDownloaderCore/ChatDownloader.cs) infers numbers from message text. It is not verified payment evidence. Valid values are retained as `replayBitsEstimate` with an explicit estimate disclaimer in `replayDonationText`, including JSONL and AI context. Hovering the original chat text shows the estimate; it does not increase donation counts or monetary totals.

Automatic detection still starts when any linked broadcast is live and ends when all linked broadcasts are confirmed offline. Multiple broadcast IDs on the same channel are retained as separate sources, including restarts and sessions spanning midnight. Existing live votes, winners, manual markers and viewer samples are preserved when replay chat is added; historical imports never vote or join recruitment.

The YouTube web replay downloader, its yt-dlp download/execution path and its parser have been removed. Official APIs do not provide full ended-chat replay retrieval. YouTube uses official live API originals for post-broadcast analysis, including when other platforms use replay mode. YouTube-only broadcasts do not enter an unsupported automatic VOD retry loop. Messages sent before the app connected or during an outage cannot be promised to be recoverable later.

Twitch uses a separately downloaded, pinned/hash-verified [TwitchDownloaderCLI](https://github.com/lay295/TwitchDownloader). CHZZK uses the web player's paged internal chat endpoint; it has no official complete-delivery contract. See the [reference implementation and stated pagination limits](https://github.com/dudska12/chzzk-chat-report/blob/main/src/vod-chat.ts). Helper binaries are local to the app and excluded from the installer. Removing a helper does not remove archived chat.

A collection can wait for a helper download started independently by the user. Pausing that collection cancels only its subscription, preserving the independent download and other subscribers, and allows a different collection to start. Normal app quit cancels the collection subscription and then the remaining download without waiting for a server response.

### Official YouTube post-broadcast access

Checked against official documentation on 2026-10-09:

| Route | Supported data | Full replay chat |
| --- | --- | --- |
| [LiveChatMessages](https://developers.google.com/youtube/v3/live/docs/liveChatMessages) | Active live chat; ended chats have a `liveChatEnded` error | Not supported |
| [SuperChatEvents.list](https://developers.google.com/youtube/v3/live/docs/superChatEvents/list) | Authorized channel's Super Chat/Super Sticker purchases in the previous 30 days | No ordinary chat or video ID for reliable broadcast matching |
| [Data Portability: sent live chats](https://developers.google.com/data-portability/schema-reference/youtube) | Messages authored by the exporting user | Not all viewers' messages |
| Official API originals saved during the stream | Messages actually received and retained | Only the captured scope can be analyzed later |

Super Chat history is a confirmed official candidate, but this change does not add a separate channel-history importer. Its records are not labeled as full replay chat or silently assigned to a specific broadcast without a video ID.

Downloads are sequential/limited, files are imported incrementally, and each source cursor is saved after its imported page is committed. Pause/retry preserves the last durable import position; helper-based retries may redownload the source file before skipping already imported records. Working files produced by external helpers are temporary, can be unencrypted while downloading, stay in the app's private work folder, and are deleted on completion/cancellation/failure. The final archive and replay-job state are encrypted.

Records carry `origin: vod-replay`, `sourceVideoId`, original timestamps and VOD offsets. This is **available replay chat**, not a complete transcript of everything sent during the live broadcast. Deleted/private/unavailable videos, missing chat tracks, moderation and changes to internal endpoints can prevent collection. Known source IDs and timestamps provide alignment; trimmed videos and missing timestamps can require adjusting the video's start time. Do not infer live viewer counts or reconstruct live poll winners from replay data.

Encrypted collection jobs distinguish manually selected whole videos (`collectionScope: video`) from matched recording sources (`recording`); legacy jobs may omit the field. `recordingKey` binds the platform, channel and broadcast ID, falling back to a known source start time. Interval limits apply only when that broadcast has multiple recordings. The first retains pre-recording originals; later segments start at `captureStartedAt` and end at their recording's end. Overlapping boundaries belong once to the later segment. An unverified broadcast identity does not invent an interval.

Changed interval/origin checkpoints cause explicit recollection to recheck previously completed imports. Out-of-range cleanup uses a recoverable intent and refreshes orphan profiles, statistics and highlights. This is separate from, and preserves, calendar deletion exclusions. A video-origin change during paged collection restarts from the beginning to avoid missing newly eligible originals.

## Throughput and recovery

The live reaction window maintains exact 10/70-second counts and viewer expiry incrementally instead of scanning the last 10,000 messages on each arrival. Display snapshots remain coalesced. Main-thread dispatch has a short execution budget and yields so controls, shortcuts and deadlines can run. Raw-recording modes spill large bursts into an encrypted receipt journal. Inputs for active polls and raffles enter this recovery journal before affecting counts, including small batches and tools used without recording. Receipt files are removed only after their originals, when recorded, and applied participation state are committed. Live-features-only mode does not create a Twitch/CHZZK raw archive; its temporary participation receipts are removed after checkpointing. YouTube official live originals still use encrypted receipts and storage confirmation.

Owner packets stay pending until archive writes and source-ID indexes acknowledge them. Disk failures retry; unexpected writer exits replay unacknowledged packets. Source-ID deduplication is disk-backed and participant counts no longer stop at 50,000; raffles and donation collection no longer stop at 10,000/50,000 entries. Read-only profile caches remain bounded. End/quit drains received work before final persistence. Sudden process/OS/power failures can still lose messages in the volatile interval before durable admission; unlimited disk failure or sustained input above capacity cannot be guaranteed lossless.

YouTube now uses the official [server-streaming RPC](https://developers.google.com/youtube/v3/live/streaming-live-chat), resumes with its page token after committed processing, and retains retrying polling as a fallback. Twitch explicitly provides [no replay across an ordinary connection loss](https://dev.twitch.tv/docs/eventsub/handling-websocket-events/). CHZZK public sockets and VOD web endpoints also cannot establish an end-to-end complete-delivery guarantee. App-level recovery and platform delivery limits are separate.

The YouTube position and original participation cutoff are saved with poll and raffle state in the same encrypted metadata after original-message storage completes. A failed save retains the previous position, and replayed messages do not count twice. Normal restart restores a position only for the same account and room, including audience tools used without recording. Rejected resume tokens do not discard the original cutoff. Account disconnect/pause, permission revocation and broadcast end clear the position; retention removes positions older than 30 days. Internal positions are excluded from renderer state and ordinary exports.

The YouTube regular-request fallback also retries the same page position. It handles seconds and HTTP-date Retry-After hints, using a server Date header when available to calculate the date interval. Missing or invalid hints retain exponential backoff; shorter hints do not reduce that interval. Long waits use bounded native-timer chunks and remain cancellable on disconnect. Both streaming and regular requests classify history against the initial connection time. A physical stream failure during commitment waits for accepted processing before reconnecting from its confirmed position.

An absent active-chat ID in video details is not filled from stale broadcast-discovery metadata. The broadcast remains live while its chat transport suspends. Reactivating the same room restores the in-memory page position and initial connection time; different rooms, account disconnects and explicit account pauses do not reuse it. Existing native-poll close requests still use the authorized account and original poll ID. Active recruitment or voting prevents a new account pause even before initial connection setup; resuming the same already-paused account remains possible so a restored poll can be closed.

Use `node scripts/benchmark-chat-load.cjs --rate 20000 --seconds 30 --mode live` for a private synthetic benchmark with an independent JSON sender, visible production renderer, active voting/recruitment and actual Windows encryption. Rates 10,000/20,000/50,000 and modes `live,deferred,replay` are supported. Reports include actual sender rate, received/saved totals, ingress/storage backlog, drain time, gaps, memory and event-loop latency. Short finite runs do not prove indefinite capacity; external platform delivery is excluded.

Events include:

| Type        | Data                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| participant | Stable platform-specific pseudonymous key, public platform account ID, observed nickname, subscription status, public roles/badges, observation time.         |
| chat        | Original text, participant key, platform, source message identifier, UTC event time, UTC receive time, historical status and observed role/subscription data. |
| donation    | Message fields plus amountMicros, currency/unit and provider type. Anonymous donations retain no linked sender identity.                                      |
| viewers     | UTC sample time and per-platform count, availability and live state. Unavailable counts remain null.                                                          |

Viewer keys use a keyed HMAC over platform and platform account ID. The same account remains linkable between sessions on this installation; identical nicknames or IDs on different platforms are not merged. Clearing all history resets this installation's analysis identities; selective date deletion preserves the key. Membership, badges and roles reflect only metadata actually supplied by a platform.

## Analysis

The viewer overview uses the capture worker’s basic sample summary without starting the detailed chat-analysis worker or index. Viewer points in the chart, filtered statistics and JSONL summaries sort by original time, then record sequence for ties; original JSONL rows retain storage order. Display decimation preserves extrema, unavailable intervals and both edges of gaps longer than 90 seconds. Pointer and keyboard inspection use all samples. Per-platform means exclude offline periods but include genuine live zero counts.

Nickname transitions follow original event time, with record sequence breaking ties. Late messages preserve intermediate changes and returns to earlier names. The recent-name list is capped at twenty entries; transition counts continue beyond that limit. Default statistics, filtered statistics and JSONL use the same rules. Profile-delivery caching is scoped to each broadcast so a late original from the previous broadcast cannot suppress the first participant record in the next one.

Derived analysis version 6 and participant-index schema 4 rebuild older caches from originals without rewriting original files. Date deletion rebuilds name observations from retained originals; clearing all history removes them. When an older original lacks its profile row, participant counts can recover from fields actually present in that original, without inventing a missing platform account ID.

Local statistics include minute-by-minute chat activity and time-addressable quantitative summaries; laughter, questions, excitement and links; token frequency and repeated phrases; participation and nickname changes; and separately totaled donation currencies/units. These are lexical statistics, not AI sentiment or video-content judgments. Queries support time range, platform, type, text and participant key. Viewer samples are actual provider counts rather than unique-chat-user estimates.

Text searches use the whole input, up to 10,000 UTF-16 units, without truncating it to a 200-unit prefix. Original queries, statistics, participant pages and JSONL scopes share NFC normalization and case-insensitive matching. Consecutive spaces remain distinct and are preserved when copying displayed originals.

Repeated phrases match the whole message after trimming, lowercasing and collapsing whitespace. Long phrases use full-message hashes, retaining at most 10,000 count keys and ten top long display bodies. Older derived statistics are rebuilt from encrypted originals without rewriting original files.

The UI reads summaries and the required record range, while raw messages remain in chunk files. Chat starts with the newest records and loads older batches of 100 as the list scrolls down, rendering only nearby rows. A timestamp/session UUID/event-sequence cursor excludes duplicates. Live refreshes occur at the top of the list and preserve the position of readers browsing older records. Display indexes have documented bounded capacities; original events remain in the archive. Storage failures are surfaced, and missed capture counts are retained rather than reported as saved messages.

The statistics participant roster pages through all matching viewers independently of the summary's top 30. It uses the same time, platform, chat/donation, text and participant filters, ordered by descending chat count with analytical key as a tie-breaker. Each request reads at most 120 encrypted profiles. Reading a live deferred-mode roster does not start detailed analysis.

Fractional-minute UI inputs use a shared conversion to the nearest integer millisecond. Originals, statistics, participant pages, JSONL export, AI preview and execution share inclusive endpoints. For example, `4.1–4.1` minutes selects originals at 246,000ms.

Below the head, the five-second refresh queries only the active recording's sequences after the last confirmed watermark. Every page shares one upper sequence boundary and the existing filters, with at most 100 rows per request. New originals within the loaded range are merged while preserving the reader's row and offset. Older unread rows remain available through ordinary continuation. The watermark advances only after every update page succeeds, so retry cannot skip a failed continuation. Unrelated recordings are neither prepared nor decoded for updates.

## CLI/API analysis interface

The analysis exporter writes UTF-8 JSONL asynchronously. [Optional AI connections](ai-integrations.md) use the same timestamps and analytical speaker IDs to build a bounded context, only when the user runs analysis. Exports use the following schema:

1. manifest: schemaVersion=1, format=streamer-assist-timeline, session/capture times, snapshotAt/snapshotSeq, source metadata, time basis and identity mode.
2. Participant and event rows in capture sequence, including original UTC timestamps and at offsets in milliseconds.
3. markers: highlight positions and the local statistical evidence.
4. summary: method=local-statistics-v1, activity bins, quantitative segments, participants, viewer samples and aggregates.

The [official message schema](https://developers.google.com/youtube/data/live/reference/rest/v3/liveChatMessages) supplies authored milestone text in `memberMilestoneChatDetails.userComment`. Only a nonblank authored comment enters chat and participation; generated membership notices are not substituted. Donation `providerType` distinguishes `super-chat` and `super-sticker` in originals, history labels, JSONL and locally prepared AI context. Missing legacy kinds are not inferred. Sticker descriptions are preserved because the API does not supply sticker image URLs.

Default exports use pseudonymous profile nicknames and remove public native viewer IDs and source message IDs; analytical speaker keys remain. Broadcaster names, account IDs and account keys are also excluded from broadcast and replay sources. Video/broadcast IDs and source times remain as provenance, so this does not guarantee anonymity. A desktop checkbox permits public identity fields. Broadcast titles, chat text, quoted examples and marker notes remain original and can contain identifiers. The manifest labels viewer content untrusted: AI adapters treat it as analysis data rather than executable instructions.

Header Markdown exports escape literal angle brackets and Markdown punctuation in titles, markers and reaction examples. JSON and stored originals remain unchanged.

API requests, login tokens and the HMAC secret are never included in the export. An in-progress export is a snapshot rather than a continuing stream.

Session metadata, markers, originals and statistics share one capture-sequence boundary. `snapshotAt` records when that boundary was captured; `snapshotSeq` is the last included original sequence. Sequence numbers distinguish inputs with identical timestamps, and concurrent files retain their separate boundaries. New inputs continue recording during export.

## AI execution settings and retained results

JSONL exports and the app's AI results are managed separately. An analysis request identifies a function with `functionId`; the app resolves its AI, CLI/API mode, model and reasoning level from individual function → group → overall default. An unavailable assignment displays its reason and blocks execution. Later settings changes do not alter a running analysis.

Request entry enforces both the existing 6,000 input-unit limit and the actual UTF-8 allowance: 10,240 bytes for API, 9,215 bytes for CLI. Typing/pasting stops at complete code-point boundaries, and a usage counter appears near the limit or after clipping. Composition input defers clipping and preview until composition ends. Changing AI mode preserves an existing over-limit draft and waits for an edit.

Long-result clipping uses one pass rather than repeatedly measuring growing prefixes. CLI output, saved results and result queries retain the same 90KiB text limit and truncation indicator. A canceled preparation cannot return to running when a late original/participant-ID query finishes. Minute totals preserve each broadcast's elapsed times and bin widths; mixed resolutions retain their own row widths.

`ai/settings.json` stores connections, model caches and group/function assignments as ordinary JSON without API keys. Keys live in `ai/credentials.enc` and results in `ai/results.enc`, protected by Windows encryption. CLI authentication uses each CLI's own profile storage format.

Results record the function ID, inheritance source (`assignmentSource`), actual AI/mode/model/reasoning, request, scope, transmission preview, usage, cost, quotas, status and text. Retention count, file size and text length are bounded; truncated responses are labeled in the UI. Selecting or deleting results is separate from managing the source chat archive.

New results also retain the provider name observed at execution. Removing/reimporting a compatible API with the same ID cannot rename an older result. Legacy custom-provider results without a recorded name display their connection ID rather than borrowing the replacement's current name.

Provider references: [YouTube live statistics](https://developers.google.com/youtube/v3/docs/videos#liveStreamingDetails.concurrentViewers), [Twitch streams](https://dev.twitch.tv/docs/api/reference/#get-streams), [CHZZK events](https://chzzk.gitbook.io/chzzk/chzzk-api/session).

## Date browsing and disk management

Chat history opens across all dates and broadcasts. Use the broadcast selector or CHZZK, YouTube, Twitch/all-platform filters. Each row shows original local date/time. Search, participant, chat/donation and per-broadcast elapsed-minute filters remain available.

In **Date / disk management**, switch between day, Monday-based week and month views. Click multiple items, Shift-click a range, select a start/end date, or select all available days. Date selection survives zoom changes. Pagination adapts to the window without page scrolling.

Selected size sums actual encrypted original-file lengths, including chat, donation, participant and viewer events. Shared statistical/date indexes are excluded; filesystem allocation-unit usage is different. Legacy files spanning multiple dates are counted once for the selected scope and shared size is identified. Space reclaimed can differ after preserving needed participant profiles and compacting shared files.

Active recording dates are protected from deletion but remain selectable for reading. A deletion preview must match the current broadcast scope, selected dates and archive content revision. The UI cannot use the previous scope's token or capacity while a fresh preview is pending. Completing a save dialog revalidates that its recording still exists.

Date deletion waits for an active export snapshot before rewriting originals. A later import can reuse sequence numbers without mixing its source, original or speaker into the completed older file. Date deletion and replay completion refresh open lists in other windows, removing deleted rows and showing newly imported originals within the retained filters.

A save dialog opened before YouTube revocation exports the current cleaned recording when accepted afterward. If file writing has already started, original-message deletion waits through the final file commit. Previously exported files remain user-managed; new exports after deletion exclude the removed information.

Deletion requires date/size confirmation, protects active broadcasts, preserves other dates and markers, and rebuilds statistics. An encrypted deletion intent completes interrupted compaction on reopening. Exports and external backups remain separately managed. Selective deletion keeps the installation identity salt; clearing all history resets it.

The production writer keeps a one-second flush and uses larger batches bounded by 20,000 events / 8 MiB. The compatible synchronous fixture/legacy store retains its 256-event / 128 KiB policy. Sequence cutoffs keep reads consistent. Date/time indexes skip unrelated files; quiet capture avoids unchanged checkpoint writes. Selected-date disk size covers encrypted original batches; shared derived SQLite/statistical indexes are excluded.

Separate supported-platform VODs are merged for highlights using an occurrence-time disk index. YouTube uses only originals received through the official live API. Automatic statistics/highlights are local computations, separate from external AI analysis.

Historical YouTube catch-up remains in originals, counts and statistics but is excluded from live/reconstructed highlights and their reaction evidence. Supported CHZZK/Twitch VOD originals remain eligible on the replay clock despite their historical flag. The live window, stored statistics and marker evidence share laughter/excitement rules, requiring an independent exclamation boundary for 와. Keyword filtering excludes laughter-only Korean jamo before and after normalization. Statistics cache version 5 rebuilds older derived caches from originals without rewriting original text or changing chat counts.
