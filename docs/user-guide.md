# User guide

[한국어](user-guide.ko.md) · [Product overview](../README.md)

Try the tools with generated chat first, then connect a real broadcast. The interface is Korean.

[Windows and chat](#windows-and-chat) · [Connections](#platform-connections) · [Chat history](#chat-history-and-date-selection) · [Tabs and windows](#tabs-and-window-layout)

## Try it offline

1. Before connecting a channel, select **연결 없이 체험하기** on Home. You can also enable **설정 → 일반 → 테스트 채팅** (Settings → General → Test chat).
2. Start a **시청자 추첨** (viewer raffle), **숫자 투표** (number vote) or **도네 투표** (donation vote). To spin a roulette wheel, just enter its items.

The app generates sample messages without accounts or payments. Turn test chat off before using a real broadcast. Turning it off resumes broadcast monitoring for connected channels, while preserving an explicit disconnected state.

Changing test entry rules preserves each sample viewer's identity and winner exclusion. Test chat can be enabled again for a resumed test raffle. End real-platform recruitment and votes before enabling it.

<details>
<summary>Trying the development build</summary>

Run `npm run dev` and enable **설정 → 일반 → 테스트 채팅** (Settings → General → Test chat). To try highlight detection as well, start recording in **방송 타임라인** (Broadcast timeline).

Generated events create highlights, raffle entrants and sample donations. A test platform appears while demo mode is active. Demo events do not post platform polls or charge donations. Turn test chat off before using real platforms. Roulette works independently.

</details>

## Windows and chat

Right-click **방송 타임라인** and choose **새 창에서 보기**. Keep a raffle, vote or wheel in the original window while you review the timeline in the new window. Right-click a tab and choose **탑바 숨김** to hide the top bar, or use `F11` for fullscreen.

Select the window you want to show in OBS and check the preview. Chat dialogs, winners and settings opened in the captured window are visible to viewers. **설정 → 일반 → 작업 창 캡처 제외** excludes all app windows, including detached ones, from supported Windows capture methods. Keep it off when showing the app on stream. Check broadcast audio separately.

| Control | Effect |
| --- | --- |
| Eye button in a viewer or winner dialog | Hides chat and stops speech for that platform account across windows. Select it again to show new messages. |
| `Ctrl+Shift+H` or **설정 → 일반 → 전체 채팅 가리기** | Hides all viewer and winner conversations and stops speech. A matching marker shortcut takes priority. |
| **전체 채팅 재개** | Shows new messages while keeping individually hidden accounts hidden. |

These choices last until you quit the app. Chat archives, raffle entries and vote totals stay intact.

### Low-memory mode

Use **설정 → 일반 → 앱 실행 → 메모리 절약 모드** to save your choice. After the stream, quit the app including the tray and reopen it. This optional setting disables hardware acceleration and may increase CPU use and reduce animation smoothness. It defaults to off.

## Platform connections

An open representative-profile menu stays anchored to its button and inside the window when you resize the window or text. Its focused item, saved profile and avatar remain intact.

Open **설정 → 플랫폼 연결**.

| Platform | How to connect |
| --- | --- |
| CHZZK | Enter a public channel URL or channel ID |
| YouTube | Approve in the browser as the broadcast channel owner |
| Twitch | Approve chat reading in the browser as the broadcaster |

Audience tools show connected platforms. Select one confirmed live with chat ready; offline or unknown-state platforms cannot start participation.

After system sleep, the app refreshes broadcast information and reconnects chat. A connection is not shown as ready and cannot start a new vote before approval. Existing recordings, polls, recruitment and the committed YouTube resume position are retained. Explicitly disconnected chats remain disconnected.

Click the broadcast profile in the header to choose a representative from connected platforms. It shows the channel name, profile picture and live status, and saves your choice across restarts. Automatic selection prefers a live connection. A disconnected representative falls back to another connected account and returns when reconnected. This does not change participation targets in each tool. An unavailable picture falls back to the channel's initial. Paused YouTube connections show **일시 중지** in both the header and profile picker, including after restarting.

The header and picker use the same broadcast status: **연결됨** when monitoring is stopped, **방송 미확인** when a lookup fails or the status has not been observed, and **방송 대기** when the broadcast is confirmed offline. Refreshed CHZZK channel names survive restarting. A newly connected platform's picture updates automatically even while another platform's profile lookup is still pending.

An open profile menu keeps the autohide header visible so its lower items remain clickable. Enter opens it and focuses the current choice. Up/Down also open the menu; arrows, Home and End navigate inside it, and Escape closes it and restores the trigger. While a preferred channel is disconnected, **자동 선택** is checked without erasing the saved preference; reconnecting restores it. Fallback initials preserve whole emoji and combining graphemes.

Twitch online/offline notifications and periodic lookups update one shared broadcast state used by profiles, participation, automatic recording and round closure. A lookup started before a notification cannot overwrite that newer state. Revoking only a broadcast-status subscription preserves chat and the confirmed broadcast state; periodic lookups still detect its end. Revoking chat authorization requires reconnecting the account.

Check the [platform limits](#platforms-and-limits).

<details>
<summary>Reconnection, authorization and developer setup</summary>

Open **설정 → 플랫폼 연결** (Settings → Platform connections).

| Platform | Connection                                                                                  | Participation                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| CHZZK    | Public channel/live URL or channel ID, without login or developer app registration.         | Read-only chat, keyword votes, raffles and supported Cheese messages. Copy instructions to announce them yourself. |
| YouTube  | Browser login as the broadcast channel owner; active broadcast chat is found automatically. | Chat commands, native live polls, raffles and supported Super Chat messages.                                       |
| Twitch | Browser Device Code login as the broadcaster; the app connects to that user's own channel. | Chat highlights, number votes and subscriber/founder raffles. Bits donation voting and Twitch native polls are not supported yet. |

Your own YouTube-enabled build needs [developer OAuth configuration](development.md#youtube-oauth). Users grant access in the browser rather than entering tokens. With no active broadcast, the app waits; **방송 채팅 다시 찾기** searches again.

During YouTube login, **로그인 취소** cancels the current authorization request and makes login available again. A late response from the canceled attempt cannot overwrite the retried account.

At startup and periodic maintenance, the app checks the saved YouTube authorization-check age. Checks due after a day also cover paused accounts without resuming their chat connection. Short app sessions preserve that age across restarts. Revocation and retention cleanup preserve other platforms' current conversations, speech queues and connections.

New YouTube connection pauses are blocked during active recruitment or voting, including immediately after restart. If an active poll was already saved with a paused account, resume that same account and then close the original poll.

After a temporary YouTube chat interruption, the app resumes from the last committed position. A rejected position is discarded before retrying with backoff; messages received after reconnecting use the original connection time for participation, while older history stays excluded. Recovery is limited to recent messages returned by the official API and does not guarantee every message after a long interruption. Confirmed chat end or disablement stops retries for that chat. An ambiguous terminal response is shown as **채팅 종료** (Chat ended), without guessing whether the broadcast ended or chat was disabled. A new broadcast chat can still connect.

Disabling chat while the broadcast remains live shows **채팅 사용 중지** and stops attempts to that room. The next broadcast check that confirms reactivation reconnects immediately. The same room resumes its saved position; a different room starts fresh. Normal app shutdown and restart restore the position and original participation cutoff for the same account and room, including polls and raffles without recording. Account disconnect/pause, permission revocation and broadcast end clear the position; positions older than 30 days are not used.

Twitch-enabled builds need a [Public client configuration](development.md#twitch-oauth). The browser opens Twitch's activation page; approve chat read access using the code shown in Settings. Login can be canceled in the app. Twitch chat can connect while the channel is offline. If authorization expires or is revoked, reconnect the account. A local logout removes the saved tokens; permissions can also be revoked in Twitch's Connections settings.

If Twitch validation temporarily fails at startup, a later successful broadcast lookup automatically retries chat connection. A periodic validation request failure preserves an otherwise healthy chat socket and retries on the next interval. Confirmed invalid account authorization still ends the connection.

Confirmed Twitch revocation from a profile request or EventSub immediately retires its socket and old receive callbacks. Existing ballots and entrants remain, and other connections continue. A round whose only target was Twitch stays available for retargeting or manual closing. Mixed rounds end when their remaining connected target broadcasts end; a removed Twitch account cannot prevent that closure.

New participation targets show connected platforms, and only confirmed live broadcasts can be selected. Offline or unconfirmed broadcasts are disabled and rejected by the backend. Selected platforms also need live chat ready. Live settings can change platforms and commands while preserving existing votes. An already selected platform remains removable in live settings after disconnection. You cannot start a vote with no platform selected.

</details>

## Timeline and highlights

Use **기억할 순간 → 시간표만 저장** to send an editor just the marker times, suggested clip starts up to 15 seconds earlier and reaction counts. The Markdown table omits titles, notes, chat and account IDs.

In **방송 타임라인**, choose **개요 · 채팅·후원 · 채팅 통계 · AI 분석 · 영상 편집 · 다시보기 수집**. Start recording in **개요** and add notes under **기억할 순간** while recording. When viewing a past broadcast, choose **현재 기록으로 이동** to return to the live recording.

Select a broadcast on the right. In **채팅·후원**, use the broadcast and date selectors in the archive panel. In a narrow window the tabs scroll horizontally and the **기록 내보내기** button shows an arrow icon.

Viewer-axis values and timestamps retain their proportions when the window grows and follow the text-size setting. Keyboard focus appears inside tab buttons and filters. See the [timeline screen](assets/screenshots/timeline.png).

1. Press **방송 기록 시작** to record. Enable **방송 자동 감지** for automatic start.
2. Press **마커** or the global shortcut at a moment to revisit. Installed builds default to `Ctrl+Shift+F8`.
3. Press **방송 기록 종료** to save. Chat, viewer samples and marked moments remain available.

If no account is linked, choose **플랫폼 연결** on the raffle or poll setup screen. Your draft stays in the tab while you visit connection settings. Once live chat connects, polls and raffles work even before you start recording. To use only the audience tools, turn off **설정 → 일반 → 자동 방송 감지** (Settings → General → Automatic broadcast detection). Votes and entries continue when you start or stop timeline recording. A number poll started during a recording saves its result to that recording.

Every window shares the same recording. Closing a timeline tab preserves collection; stopping recording affects all windows. Automatic highlights are editing candidates found from chat reactions.

YouTube chat from before the initial connection remains in originals and chat statistics but does not create automatic highlights when analyzed after recording. Current reactions and supported-platform VOD chat retain their respective highlight clocks.

<details>
<summary>Automatic detection, shortcuts and highlight conditions</summary>

Recording start/stop, chat/donation records, viewer samples and markers are shared by every timeline tab and window. Adding, cloning or detaching a tab does not create another platform connection or collector. Polls, raffles and other tools consume the same platform workers' data. Closing all timeline views leaves common recording running; **방송 기록 종료** stops it for every window. Each tab can independently choose search filters and a past broadcast to display.

Enable **방송 자동 감지** in the timeline or Settings → General. Any connected channel confirmed live starts recording without waiting for slower platforms; recording ends when every recording target is confirmed offline. A failed request remains unknown and does not close the timeline. The earliest available platform start time becomes the common clock; if unavailable, detection time is used. Capture begins when this app collects messages, so missing earlier chat is not reconstructed.

Manual recording remains available: enter a title and elapsed seconds, then press **방송 기록 시작** (30 minutes = `1800`). Manually stopping an ongoing detected stream prevents its immediate restart. This block, and its removal when that broadcast ends, survive app restarts; the next broadcast on the same channel can record normally. Re-enabling automatic detection also allows the stopped current broadcast to resume.

That stopped broadcast stays out of another platform's new automatic recording. Its audience tools remain available, and a new broadcast can join recording again. The final all-offline response does not add an invented zero-viewer sample, preserving the observed live average.

When YouTube supplies an actual end time, recording closes at that time. If another recording target has no known end time, its offline observation bounds the session instead. After restarting an unfinished recording, the app checks the original YouTube video for its end state.

While automatic detection is disabled, another broadcast is not added to the existing automatic session. Re-enabling it first reconciles known ends and successors so they remain separate recordings; independent polls and raffles continue throughout. Replacing a CHZZK channel closes the old automatic session when none of its recording targets remain connected, then records the new channel separately.

**저장한 기록 분석** (Analyze saved records) preserves a pending replay collection's original deadline. Cancelling analysis or closing the app during analysis preserves the collection's waiting or paused state.

Record a moment with the global shortcut or the **마커** button. Defaults are `Ctrl+Shift+F8` for installed builds and `Ctrl+Alt+F8` for development. Holding the shortcut creates one marker; release and press again for the next marker. Fast separate presses each create a marker. In **설정 → 일반 → 타임라인 기록 단축키**, click the capture field and press a combination or function key. Plain F11 toggles fullscreen. The previous shortcut is retained if registration/save fails.

If another program holds the shortcut, Settings and the tray show **등록 필요** (Registration required). Failed registration retries every second, so releasing the conflict restores the same key without restarting. Retries pause while entering a shortcut, and saving a different key retires the old key's retry.

The viewer graph shows platform-reported concurrent counts, with an aggregate or per-platform view. Failed lookups, offline periods and intervals longer than 90 seconds without samples break the line. Per-platform averages use available live observations, including genuine zero counts. Offline samples read **방송 아님**; platforms with only offline observations are omitted from the selector. Markers and records adapt to the window with pagination.

Pointer and arrow-key inspection use the complete original sample sequence, retaining the chosen observation as new samples arrive. Samples display chronologically even after a clock correction. Opening the viewer overview does not trigger detailed chat analysis; use **채팅 통계** or **저장한 기록 분석** for that.

Click a truncated marker note to expand it inline, or focus it with Tab and use Enter/Space to expand and collapse. Expansion brings its panel into view; scroll within the marker list to read the end. Short notes remain plain text. If resizing the window or text reduces the page count, Previous/Next still move one page from the displayed position.

New recording titles and marker notes have surrounding whitespace removed. Blank input uses **새 방송** or **하이라이트**; meaningful interior spacing remains. The recent ten-second chat count appears only for the current recording, so viewing an ended broadcast does not show another broadcast's live activity.

Isolated valid samples appear as dots. The time axis follows broadcast elapsed time, and peak viewers are calculated from the full sample history. The minute chart in **채팅 통계** shows up to the last 100 minutes of the selected range, preserving intervals with no chat. Its bar heights use the largest chat count within the displayed window.

Automatic highlights need at least **15 messages from 5 participants within 10 seconds**, at **2.5 times** the preceding 60-second baseline, with a 45-second cooldown. Reopening the app preserves the last automatic highlight's cooldown for the current recording; starting a new recording resets it. They suggest a clip start 15 seconds earlier. These are local statistical editing candidates. No video/audio recording or external AI judgment is performed.

Delayed messages place highlights and suggested clips at their original send time. Older automatic markers are corrected using their saved source-time evidence. If the PC clock changes during recording, elapsed time, manual markers, recording end and reaction-detection intervals follow the time that actually passed. Original send and receipt timestamps remain intact.

</details>

## Chat history and date selection

Use **방송 타임라인 → 채팅·후원** to filter by broadcast, platform, text or participant. It starts with all broadcasts/dates; scroll down to load older records.

YouTube donations show **슈퍼챗 / 슈퍼 스티커** (Super Chat / Super Sticker) beside the amount. Legacy records without a kind remain unlabeled. A member's authored milestone comment is stored as chat and can enter chat polls and raffles; comment-free milestones and generated membership notices do not count as participation.

To manage stored dates:

1. Open **날짜·용량 관리** and choose day, week or month.
2. Select dates and review their size.
3. Select **선택 날짜 삭제** and confirm. Active recording dates are protected.

<details>
<summary>Search, date selection and deletion rules</summary>

Late arrivals within an already loaded time range are refreshed automatically. While reading below the top, the same message stays at the same screen position; older unread ranges remain available through normal scrolling. An update error hides the completion label, and **다시 시도** checks the missing records again.

Open **방송 타임라인 → 채팅·후원**. The default scope is **전체 방송·전체 날짜** (all broadcasts/dates). Filter to a broadcast, CHZZK/YouTube/Twitch or all platforms, chat/donation type, text or participant. A selected broadcast also supports elapsed-minute filters. Rows show the original local date/time. Scroll down inside the list to load older records continuously. Queries load bounded batches and only nearby rows are rendered. Changing filters starts a new list; live updates refresh the list when it is at the top. Text-size changes and a round trip to date management preserve the row being read and the loaded list. Changing the selected dates starts at the beginning of the new scope.

Changing the search or leaving the records view cancels the previous query. Refreshing an empty result checks only new records in the current broadcast. Large archive searches run separately from chat storage and recording stop; ongoing polls and raffles still accept participation after recording ends.

Moving the same timeline tab to another window, or closing that secondary window to merge it back, restores its filters, loaded range and reading row. If restoration fails, **다시 시도** reloads through the same saved position. Changing filters starts a new list at the top.

Readable records remain available when another broadcast file cannot be read. A notice shows the affected broadcast count; hover over it for the titles. The list does not claim to be complete. After restoring the file, select **다시 시도** to query again. When only part of the date catalog is readable, its size is labeled as confirmed storage and date deletion is disabled.

Hover over a viewer name to see its full text. Selecting a viewer also shows the full name in the active filter. Anonymous donors without an identity appear as plain text. Click a clipped chat or donation body, or focus it and press **Enter**, to open the original. Scroll or select and copy its text; **Esc** closes the reader and returns focus to the message.

Use **Page Down / Page Up / Home / End** to keep navigating the list even from a viewer button. **다시 시도** retries the failed latest-record request or the same older-record continuation. Empty-result date labels reflect the selected scope. Calendar navigation moves one visible page per click after deletion reduces the page count; cloning into a new window retains its page. Changing broadcast scope or date grouping returns to the first page.

When a viewer button has focus, incoming chat bursts preserve that row's reading position and keyboard focus. Enter still opens the same viewer. With no row selected at the top, the list continues showing the newest records first.

While recording, statistics check for updates every five seconds. A slower request is allowed to finish and update the view without overlapping another request for the same conditions. Changing the platform or search scope starts a new query; late replies for the previous scope cannot replace its results.

Chat and donations received just before recording stops also reach the list. Reading older rows keeps your place; returning to the top fetches the final records. Deleting the selected broadcast returns the query scope to **전체 방송**. Click a term in **채팅 통계** to read its contributing originals. Two occurrences in one message count twice while the original appears once.

Open **날짜·용량 관리** to manage storage:

1. Switch between **일별 / 주별 / 월별**: day, Monday-based week or month.
2. Click multiple groups, Shift-click a range, set start/end dates, or use **전체 선택**. Selecting a week/month selects its stored dates; zoom changes preserve those dates.
3. Read the selected size. It sums actual encrypted original-file lengths, including participant/viewer events. Shared date/statistical indexes are excluded; disk allocation-unit usage differs.
4. Press **선택 날짜 삭제** and review the dates/size confirmation. Dates belonging to an active recording are protected. Other dates and markers remain; statistics are rebuilt.

Active recording dates remain selectable for reading: select them and return to **채팅 기록**. Deletion stays disabled while the selection includes a protected date. Changing broadcast scope disables the previous dates and deletion control until its fresh catalog arrives; capacity shows **용량 확인 중** while the preview is pending.

Confirming deletion of another broadcast's dates does not pause automatic recording or current viewer/chat capture. Duplicate date-deletion confirmations are prevented. Replay analysis started during deletion preparation keeps running; finish it before retrying deletion.

Clearing all history in another window removes the old broadcast selection so the existing timeline can show the next current broadcast. Completing a previously opened save dialog cannot export or recreate the deleted archive. Date deletion and replay completion in another window refresh open record lists while retaining text and elapsed-minute filters.

Older shared files can span multiple dates. Their physical size is counted once in the selected scope, and shared bytes are identified. Compaction and retained participant profiles can make reclaimed space differ from the preview. Interrupted deletion resumes on reopening. No history is pruned automatically by session count.

</details>

## Analysis and exports

In **채팅 통계**, inspect chat activity, reactions, frequent terms and participant statistics.

Nickname changes follow original message times, including late deliveries and returns to earlier names. Change counts continue beyond the twenty-entry recent-name list. Late messages from a previous broadcast do not prevent the same viewer from appearing in the next broadcast's participant count.

Laughter-only repetitions are excluded from conversation keywords while still counting as laughter reactions. Original text and chat counts remain. Live detection, reanalysis and marker evidence share reaction rules so an ordinary word such as 와이파이 is not treated as an exclamation.

Use the arrows under **참여 시청자** to browse every viewer matching the current filters. Page size follows the window and text size. Selecting a name opens that viewer's original records in the same scope; returning to statistics keeps the roster page. Changing the broadcast or search scope starts at the first page.

History, statistics and AI time ranges accept fractional minutes. `4.1` minutes means 4 minutes 6 seconds. Bounds round to milliseconds and include records at both endpoints; equal bounds select that single instant. An empty bound is unrestricted.

| Export | Purpose |
| --- | --- |
| **기록 내보내기 / JSON** | Save broadcast title, times and markers as Markdown or JSON |
| **분석 데이터 내보내기** | Save chat, donations, viewer samples and statistics as JSONL |

In **방송 준비**, choose a broadcast before exporting. The header **기록 내보내기 / JSON** controls save the selected ended broadcast or the current recording.

Broadcast choices show the local start date, time and title. An explicit broadcast selection is shared by timeline, chat records, statistics and replay within that timeline tab. **전체 방송** remains available in chat records and disables single-broadcast header exports. Export-button tooltips and native save-dialog titles identify the selected broadcast; default file names include its start date, time and partial ID. Switching between chat records and statistics keeps JSON and JSONL exports on that broadcast. Date-deletion confirmations show the number of affected broadcasts and their start times/titles, listing up to eight and the remaining count.

Pseudonymous analysis exports omit search terms from filter metadata. Original message text, titles, notes and linkable speaker keys remain. Exported files are unencrypted.

<details>
<summary>Export fields and participant identity</summary>

**채팅 통계** provides minute activity, lexical reactions, frequent terms and participant statistics. Participant keys distinguish platform accounts across broadcasts on this installation. Subscription/role/badge values reflect information actually provided by the platform.

| Export | Contents |
| --- | --- |
| Header **기록 내보내기 / JSON** | Selected broadcast metadata, markers and highlight evidence in Markdown/JSON. |
| **분석 데이터 내보내기** | JSONL with times, participants, chat, donations, viewer samples, markers and local statistics. |

Search uses the whole input up to 10,000 UTF-16 units, preserving consecutive spaces copied from displayed chats. Repeated phrases compare the whole whitespace/case-normalized message, so a shared long prefix does not merge distinct messages. Markdown exports preserve literal angle brackets and punctuation in titles and markers.

Default JSONL removes public native account/message IDs and broadcaster names/account IDs from source metadata, and uses pseudonymous nicknames; analytical speaker keys remain linkable. **공개 닉네임·플랫폼 ID 포함** includes public identity fields. Video/broadcast IDs remain as provenance. Broadcast titles, chat text, marker notes and reaction examples stay original and may contain personal information. Exports are ordinary unencrypted files.

</details>

## Viewer raffles

After recruitment ends, select **다음 모집 준비** to reuse and edit your rules. Only **새 모집 시작** replaces the previous list and winners. Select **다시 추첨하기** to draw again from the same list.

Each tab keeps its next-raffle title, entry rules, platforms and timer draft. Starting or editing recruitment in another window leaves that draft intact. **추첨 초기화** clears the shared roster and draw history plus the form in the tab where it was clicked; pending drafts in other tabs remain.

The live stage shows the participation method, recruitment status and elapsed time. **추첨하기** automatically closes recruitment and draws from the eligible roster. You can also close recruitment separately with **모집 종료** and draw again after it ends.

Use inline buttons to change entry mode, subscriber and previous-winner filters. Click the title to edit it. Choosing **키워드** displays the current **참여 키워드** beside the toggle and focuses it for editing. Changes apply on Enter or blur, and switching to any chat and back retains the saved keyword. Only connected accounts have platform buttons beside the participant count. Toggle eligibility for each one, or turn them all off. Reconnecting an account restores its previous button state. Entrants and winner history remain; ineligible entrants are dimmed. The new keyword applies to subsequent messages. Rules remain editable after recruitment closes and are locked during a draw animation.

Hover or click the clock to expand the timer editor sideways. Adjust the slider or enter seconds, then choose **확인** to start the countdown immediately. Leaving an untouched editor or pressing Escape closes it without applying a timer. Applying a timer to a closed roster resumes recruitment with the existing entrants. Choose **모집 재개** to keep the roster and draw history. **추첨 초기화** clears both and opens a new raffle with the default rules.

In narrow windows, the timer editor opens below the participation instructions with space for wrapped keywords. The keyword stays readable even at 150% text size; closing the editor restores the compact layout.

1. In **시청자 추첨**, recruit from any chat or a participation keyword.
2. Use the inline controls to change entry rules, subscriber/member filters and previous-winner exclusion. Toggle platform icons to choose targets, and hover or focus the clock to set automatic closure.
3. Draw during or after recruitment. The app selects one person from the complete eligible roster.

Each platform account enters once.

Elapsed recruitment time includes only open intervals. It freezes while recruitment is closed and continues from the accumulated total after **모집 재개** or an inline timer resume. Remaining time follows the newly applied countdown. PC clock corrections while the app is running preserve the countdown and actual deadline for recruitment, number votes and donation votes. This also applies to newly started rounds and newly opened windows. Restarting restores saved countdowns with the time spent outside the app included.

Save the raffle title with Enter or cancel with Escape; keyboard focus returns to the title action. Closing an untouched editor does not overwrite a title saved in another window. Keyboard dismissal of a winner returns to the draw action, or **모집 재개** when no eligible candidate remains. Moving elsewhere cancels that automatic return. The **− / + / 가** controls retain focus through consecutive key presses, both size limits and the default reset.

Platform icons distinguish CHZZK, YouTube and Twitch without visible platform-name labels; hover an icon to see its name. Most of the raffle screen is an **icon + name** participant list. Names flow according to their individual widths and wrap as whole units when the line is full. Each icon stays with its name, and pages contain only the names that fit the visible area. Names default to 28px and do not grow automatically in a larger window. Use **− / +** at the top to adjust between 18 and 48px; the middle **가** button restores the default. This choice is shared across raffle windows and persists after restart. The overall text scale in Settings applies in addition. Click a participant to open a focused view of **that viewer's broadcast chat**. The speaker button on a chat-history row opens the same view. This does not send platform private messages.

The participant count is the only numeric metric. Counts from 0–10 are exact; 11–19 display `10명+`, 20–29 display `20명+`, 90–99 display `90명+`, 100–999 display `100명+`, and 1,000–9,999 display `1000명+`. Larger rosters advance to the next page every eight seconds. Use the arrows to navigate manually or toggle automatic paging; opening a viewer's chat pauses it. Draws continue to use the exact complete eligible roster.

Participant buttons include their platform in the screen-reader name. Identical nicknames on CHZZK and YouTube remain distinguishable and open each account's own chat. The visible roster continues to show icons and names.

Page size follows the viewport, text size and measured name widths. More than 120 names stay on one page when they fit. Keyboard focus remains on the arrow while loading the next page, and additional navigation is ignored until that page is ready.

If a smaller font or larger window fits everyone, the roster collapses to one page even when you were viewing a later page. New arrivals or name changes at the end leave previously viewed page boundaries intact.

Use the **face icon** in the raffle or winner result to toggle a pixel character with speech bubbles. Hover it for its description and current state. It is off by default; the choice is shared across raffle windows and persists across restarts. Bodies, hair, tops, bottoms, hats and accessories are composed independently using eight coordinated palettes or the original artwork colors. Each draw keeps its appearance and colors when chat arrives or presentation changes. Characters render locally and never affect drawing probabilities. See the [character and winner chat screen](assets/screenshots/winner-character.png).

Changing the character display keeps the latest-chat follow mode. Reading older chat does not pull you to the bottom. Switching display modes does not replay old chat reactions; newly arriving messages trigger fresh reactions.

Use the roster **speaker**, beside the face icon, to turn on automatic chat reading. The speakers in the viewer and winner dialogs share this setting across windows and app restarts. When you select a participant or a winner appears, the reader waits about 0.8 seconds, reads the last chat message shown at opening once if available, then reads that viewer's incoming messages in order. Muting, closing, minimizing or hiding the window cancels pending speech and stops playback. Each spoken message is limited to 500 characters. The current utterance is retained with the latest five messages waiting; an idle queue receiving six messages together starts with the first one. Receiving new messages requires an active platform chat connection.

Open **voice settings** beside the speaker and select a voice card. Use the **Korean / All** filters and name/language search to find browser SpeechSynthesis and installed Windows voices. Use **Listen** to compare voices while keeping your current selection. **Stop** ends the preview. Previewing another voice stops the previous one. Review the selected voice at the bottom, then choose **Use this voice**. The choice persists across restarts and applies to both viewer and winner chats. Automatic selection prefers a Korean Windows voice. Opening voice settings pauses chat playback; closing it applies the saved automatic-reading preference.

Yuna and Google Korean are not universally bundled voices. Only voices actually provided by this device and app appear, with Korean voices sorted first. Voices available in Chrome, Edge or Safari are not necessarily available in the Windows app. Restart the app after installing voices. **On-device** voices do not send text to an external TTS service. **Online** voices send the text being read to their provider; review and accept that notice before previewing or selecting one. If a saved voice disappears, the app asks you to choose another voice.

<details>
<summary>Reel animation, eligibility and participant limits</summary>

Enabling the same rule in multiple windows applies the selected value. After eligibility rules change, drawing waits for a roster matching those rules; ordinary new arrivals do not block drawing. A request based on older rules asks you to review the current conditions.

Changing window or name size recalculates placement for the new width and height. When all names fit, the list also uses the space otherwise needed by pagination controls, so capacity does not depend on the resize direction.

The draw reel retains the entire eligible pool and frozen circular order while transmitting and rendering only names reachable in the current viewport and animation path. Large rosters keep their full candidate pool without sampled or invented filler identities. Window and text-size changes recalculate the displayed interval.

Recruit from any chat or a keyword (default `!참여`). Optional filters cover CHZZK/Twitch subscribers, YouTube members and previous winners; an optional timer ends recruitment. Twitch subscriber status comes from Subscriber or Founder chat badges.

New ordinary chat and identified live donations refresh an existing entrant's name and subscription status, including after recruitment closes or their platform is excluded. Older, historical and replay messages cannot revert current eligibility. A donation alone neither enrolls a new raffle entrant nor replaces their last ordinary chat.

An account enters once per platform. Draw during recruitment or after it closes. Cryptographically secure randomness selects one eligible entrant from the entire pool. A circular drum has exactly one equally spaced face for each draw-time eligible name. The drum repeatedly rotates downward, slowing over three seconds to stop on the chosen entrant. All eligible entrants occupy a face regardless of the currently visible roster page. Drawing closes recruitment and stops new entries; resume recruitment to accept new entrants. Existing entrants' name and subscription observations continue to update. Moving across tabs/windows resumes the same roster and draw clock; turning off the app’s draw animations shows the result directly. The draw lock prevents duplicate requests. Results persist across tabs/restarts. Choose **추첨 초기화** to clear this round and return to setup.

The complete roster is paged in entry order, including early entrants beyond the recent-100 snapshot. The former 10,000-entrant cutoff is removed.

After the winner is revealed, a separate result dialog briefly celebrates with fireworks and drifting confetti and ribbons. The last chat received before the draw appears immediately in gray. New messages from that exact account on the same platform appear below it in the accent color. Updates continue after recruitment ends while chat remains connected. The dialog keeps the pre-draw chat and the latest 50 new messages; **닫기** or Escape stops the preview. Both effects follow the saved **설정 → 일반 → 추첨·룰렛 연출** switch independently of Windows reduced motion. Turning it off stops them immediately; enabling it does not replay a previous winner.

The latest chat per participant in the current raffle is encrypted for restoration in viewer dialogs and subsequent draws after restart, even with broadcast recording off. An undismissed draw resumes with the same winner and frozen opening chat after quitting during its animation. Dismissed results stay dismissed after restart. Recorded chats are restored from encrypted originals; live dialog streams are not restored. Starting or resetting recruitment clears the previous round's separate cache. Clearing all records and YouTube deletion and retention also apply to cached chats.

</details>

Long utterances continue beyond sixty seconds while playback makes progress, then the next queued chat is read. Voices without progress events receive a length-based initial allowance.

Tab into a viewer/winner chat list to navigate with Page Up/Down. Activating **최신 채팅으로** with the keyboard returns focus to the list, so Page Up immediately reads earlier messages again. New messages preserve your position while you are reading older chat.

Closing a viewer chat opened from the raffle roster restores keyboard focus to the same viewer, even when resizing or changed nickname lengths repack the roster. Its page is shown when needed. Focus already moved to another control is preserved.

## Number votes

Select **처음부터 결과 가리기** when preparing a number or donation vote to hide totals and ranks from the first vote. **결과 보기** shows results in all windows displaying that vote. Select **결과 가리기** to hide them again.

**지난 결과 → 여기서만 보기** previews results inside the history dialog. Closing the dialog or switching rounds clears this preview.

Each tab keeps its own next-poll question, choices, platforms and timer draft. Starting or editing a running poll in another window leaves that draft intact. Only explicit edits to the chat prefix or YouTube participation method update that field's default for new tabs. Cloning an older tab or restoring a previous poll does not change these defaults.

Consecutive spaces in a prefix remain intact in setup, live instructions, per-choice commands and copied guidance. Number and donation polls accept commands with the exact displayed spacing.

1. Enter a question and **2–4 choices**, using Add or Enter.
2. Select participating platforms and start. The default chat command is `!투표1`.
3. Watch the result and select **투표 종료**. Import the ended vote into roulette if desired.

YouTube also offers a native live poll instead of chat commands. **자동 종료 타이머** sets an optional closing time from 1 second to 24 hours in minutes/seconds.

<details>
<summary>Commands, vote changes, YouTube polls and timer rules</summary>

Enter a question and **2–4 choices**. **추가** or Enter adds a choice, clears the field and leaves it focused. Enter during Korean IME composition does not add one. Rows can be edited/removed; initial guidance is placeholder text.

The default accepts `!투표1` or `!투표 1`, followed optionally by ordinary chat. Change the prefix (up to 12 characters), or leave it empty to accept an exact number like `1`. Copy the participation instructions to explain the rules.

Each platform account holds one vote; a later valid command moves it to the latest choice. Identities are not merged across platforms. Older saved polls retain their original bare-number/first-vote rules.

Choose YouTube chat commands or its native live poll. Native mode excludes YouTube chat commands from that vote to avoid counting both methods.

YouTube native votes cannot be changed after submission under its [official rules](https://support.google.com/youtube/answer/15268877?hl=en). Mixed polls label native and app chat rules separately. YouTube-only native setup hides chat command controls and ignores an invalid, unused prefix. Switching back to chat restores the draft prefix; any poll with chat targets still requires a valid command format.

If a closed native poll has no final tally when YouTube's broadcast end is confirmed, it shows **최종 집계 확인 필요** and **다시 확인**. Provisional counts do not become a final ranking or roulette input. This also applies when another platform in a mixed poll remains live, and the missing-final state survives restarting. An explicit retry that receives real final counts updates the result and its original recording.

Completed legacy polls that stored both an end time and YouTube counts are restored as **저장된 결과**. Their saved counts support ranking and roulette import, with provenance distinct from a current API confirmation. Polls explicitly saved with an unconfirmed tally remain pending.

Enable **자동 종료 타이머** and enter minutes and seconds to finish automatically after 1 second–24 hours. It is off by default. The broadcast view shows the time remaining. One backend owns the deadline across tabs/windows, including after a tab closes or the app restarts. Failed native YouTube poll closes are reported and retried.

For native YouTube polls, the timer requests closure and the API confirms when the poll ends. During retries, **종료 요청 중** and elapsed time are shown, and both YouTube votes and other platforms' chat votes remain open. The result stores the confirmed end time. Chat-only polls retain their exact scheduled cutoff.

Starting opens the live view with totals, percentages, participation instructions, elapsed time and optional time remaining. **결과 가리기** hides results, **실시간 설정** edits current rules, and **투표 종료** finishes. Ended results and the frozen timer remain; **새 투표** opens a blank form. Import ended results into roulette. Hidden results stay hidden when moving between the setup and result views of number and donation polls.

Hidden results disable **결과로 룰렛** regardless of whether any votes exist, and stay out of the roulette import list. Reveal them with **결과 보기** before importing.

Live counts update smoothly. Deleting or renaming a choice and starting a new round cannot reuse another choice's previous displayed number. Closed results show matching final counts, totals and ranks from their first render. Accessible percentages use the same one-decimal precision as the visible values.

If all current participation connections are down, number and donation polls show **투표 대기** and stop displaying entry commands or offering instruction copy. Existing votes remain; entry guidance returns when a connection recovers. Copied instructions name only targets currently ready to receive input. Ended polls cannot copy entry instructions, including from setup.

Hiding results also hides per-choice counts in live settings, including when visibility changes from another window while the dialog stays open. A settings conflict preserves the existing input values and hides counts; closing and reopening shows counts matched to the current choices. Adding a choice moves focus directly to its input, and Tab continues through the controls. Changing participation platforms retains the platforms previously used in that round's result source labels.

Use **지난 결과** in number and donation polls to reopen completed results. Questions, choices and counts survive new polls and app restarts, including polls started without recording a broadcast. Late final YouTube tallies update the corresponding previous poll. Donation polls started during a recording are also included in that recording's JSON and JSONL exports. Clearing all records, removing YouTube data and YouTube retention cleanup also cover archived results.

When YouTube is an available participation target, copied number/donation poll instructions fit its [200-character chat limit](https://support.google.com/youtube/answer/15270973?hl=en-EN). Long question/choice descriptions use `…`; every command and the participation/payment rules remain intact. The poll's saved question and choices are unchanged.

Encrypted recovery receipts protect inputs before they affect poll or raffle counts, including tools used without recording. Restored legacy polls that outlive a recording archive their results with the recording in which they opened. If an old format does not identify a unique owner, the result stays in past results rather than being assigned to an unrelated broadcast.

Live edits can change the question, choice labels, command prefix, platforms and timer while retaining received votes. Remove only choices with no votes; add choices up to a total of four. Choices with votes can be renamed. Already received inputs finish processing before settings are applied. New rules apply to messages subsequently received by the app, using receipt time even when platform clocks differ or delivery is delayed. Previous messages are not recounted. An untouched timer keeps its deadline; changing it starts the new duration from Apply. The YouTube API does not support editing a running native poll's question or choices. If another window changes settings first or starts a new poll, close and reopen the dialog.

</details>

## Donation votes

Each tab keeps its next-poll question, choices, amount rule, command, platforms and timer draft. Starting or editing a poll in another window leaves that draft intact. Temporarily changing the live currency and returning restores the prior platform selection. Applying uses only platforms supporting the selected currency; a platform explicitly turned off stays off.

Setup and live settings remember each currency's entered amount during editing. Returning from KRW to USD and back restores the original KRW amount. A newly selected currency starts at 1,000 KRW, 100 JPY or 1 for other supported currencies, without exchange-rate conversion. Live counting rules change only when Apply is pressed.

Count qualifying new CHZZK Cheese or YouTube Super Chat messages.

**실시간 설정** also changes the donation amount, currency and counting method during a vote. Existing votes are retained without conversion or resetting; only new donations use the new rule. Amount-based contributions remain accumulated. In one-vote-per-viewer mode, only the most recent ballot cast in that mode moves to the viewer's new choice. The live participation guide reflects the current rules.

The one-vote live view shows **1표만 선택 변경** (only one ballot moves), with its exact scope on hover. Copied instructions also state that earlier amount-based votes remain in place.

1. Set the question, **2–4 choices**, command and currency.
2. Choose one vote per person or votes by amount.
3. Start, review results and end. An optional closing timer is available.

Different currencies are not converted. Ordinary chat, anonymous donations, stickers and historical messages are excluded. Twitch Bits donation voting is unsupported. Imported anonymous CHZZK donations retain their public text and amount, with no account, nickname or subscription association. They remain anonymous even in JSONL exports with identities enabled.

<details>
<summary>Amount examples, currencies and deduplication</summary>

Choose 2–4 options, a command (default `!투표`), currency and amount rule. The optional **자동 종료 타이머** takes minutes and seconds (1 second–24 hours) and keeps its deadline across tab/window moves and app restarts.

New polls and live amount edits require at least 1 for KRW/JPY, or 0.01 for the other supported currencies. Setup and live controls use that same keyboard/spinner increment. Explicit amounts at or above the minimum retain up to six fractional digits exactly. The one-vote and amount-multiple buttons expose their pressed state to assistive technology.

| Rule                    | Behavior                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| **One vote per viewer** | A donation at or above the minimum gives one vote. Another qualifying donation changes the viewer's choice. |
| **Votes by amount**     | Each donation adds `floor(amount / amount-per-vote)` votes. Remainders do not carry to later donations.     |

At 1,000 KRW per vote, 2,500 KRW gives 2 votes; a later 500 KRW gives none. CHZZK Cheese uses KRW. YouTube Super Chat must match the selected currency (KRW, USD, JPY, EUR, GBP, CAD or AUD). Other currencies are skipped and reported, without conversion.

Only new supported donations with identifiable accounts and valid commands count. Ordinary chat, anonymous donations, stickers and historical messages are excluded. Duplicate donation IDs are ignored, including after restoring results.

The live view and **참여 안내 복사** (Copy participation instructions) include the current amount rule and **익명 후원 제외** (Anonymous donations excluded).

Donation votes have the same broadcast view and roulette import. The former 50,000-event cutoff is removed; one billion votes per choice remains the arithmetic limit.

</details>

## Weighted roulette

1. Enter **2–12 entries** and weights, or import an ended vote.
   The wheel preview reflects entry names, colors and weights, smoothly growing or shrinking slices when entries or weights change. Blank entries and zero-weight entries leave no filled slice.
2. Select **시작 → 돌려!**.
3. Watch the wheel stop on the selected entry.

Slice sizes match actual probabilities. Zero-weight entries cannot win, and entries cannot be edited during a spin.

<details>
<summary>Weight bounds, motion and saved state</summary>

Create **2–12 unique entries** with integer weights from 0 to one billion, or import combined results from an ended vote. Zero-weight entries cannot win; the total must be positive.

Canonically equivalent Korean spellings count as duplicate names. Names containing only whitespace or invisible characters are rejected, while meaningful emoji and intentional inner spaces are preserved. Deleting an entry keeps the remaining entries' colours.

Select **시작 → 돌려!**. The Node engine securely chooses a weighted interval. Slice sizes, displayed percentages and draw probabilities match; the animation stops on the selected slice.

Each spin randomly takes 4–7 seconds; there are no duration settings. Turn off **설정 → 일반 → 추첨·룰렛 연출** to reveal the result immediately. This saved control defaults on and is independent of Windows reduced motion. It applies to the viewer reel, ordinary roulette, poll-result roulette and donation-result roulette across windows and restarts.

Editing/import is locked during a spin. Switching tabs or moving to another window continues the same draw with its remaining rotation and result. System clock corrections do not change when the draw completes. Title, entries and weights persist locally; Settings → Info & Data can reset them after confirmation.

Reopen a saved closed list by title under **+ → 닫은 룰렛**. Lists remain available alongside other roulettes, after merging their former window, and after restarting the app. Reopening a spinning tab continues the same draw. Sending vote results to roulette opens a separate tab and preserves existing lists. **이 PC의 룰렛 목록 초기화** clears roulette lists in every window, including closed lists.

Activating **결과로 룰렛** with the keyboard focuses the new roulette title; the first Tab reaches **항목 수정**. After a keyboard draw, focus returns to **다시 돌려!**, ready for another Enter. Moving to another control or clicking elsewhere cancels that automatic return. Long titles wrap fully, including their final round number, in small windows.

Long winning names wrap to show the complete label. The highlighted winner scrolls into the right-hand list's visible area even with effects disabled. Resizing, changing text size or reopening a result also keeps that row visible. Scrolling the list does not move keyboard focus.

Removing YouTube data or applying its retention cutoff also removes roulettes imported from results containing YouTube tallies, including open lists, closed copies, active results and browser caches. Manually created lists and results using only other platforms are preserved. Retention uses when the original poll started collecting data, rather than when it was imported.

Older lists without source metadata appear under **목록 확인** during cleanup. Choose **보존 · YouTube 없음** to preserve a list without YouTube data, or **삭제 · YouTube 포함** to remove one containing it. Cleanup retries after the choices are saved. It is not reported complete while source review or browser storage deletion remains unfinished, and can resume after restarting the app.

</details>

## Automatic video editing and ideas

1. Open **방송 타임라인 → 영상 편집**, choose a broadcast or **방송 기록 없이 열기** for a standalone project, and select a local file. A ▶ marks broadcasts with saved projects. MP4, MOV, WebM and MKV playback depends on codec support.
2. The broadcast bar shows the recording's position. Check the start estimated from the filename or file timestamps, especially after copying or editing a video. Use the pencil to enter an offset or match the current frame to a marker or broadcast start.
3. Drag the range handles, set the in and out points, or use **±15초** around the playhead. Focus the video to use Space for playback, the left and right arrows to seek a second, and I and O to set the range. Add timed notes in **메모**.
4. Choose highlights, shorts, thumbnails or captions, or type a question. Click thumbnails to exclude them. **장면 저장** saves selected stills and a prompt to a new folder for use with an external chat app.
5. To analyze in the app, assign an image-capable model using a 0.2.0 or newer connector with a supported API or the OpenAI Codex CLI. Refresh model discovery after updating. Confirm to send up to 16 selected stills, timestamps, your prompt, any chosen previous answer excerpt and any approved transcript. Visible personal information stays in the images. The app keeps the original video and audio local.
6. Click answer timestamps to seek, choose **이어 묻기** for a follow-up or **새 아이디어** for a fresh request. **편집안 복사** copies notes and ideas in time order. Each project stores its position, range, notes and answers encrypted on this PC. Use **다시 연결** to locate a moved original. **작업 삭제** preserves the original.

### Make different films from one broadcast

Assign a Claude or OpenAI Codex CLI connection to **영상 편집** and **자동 편집** opens this workspace. API connections and other CLIs use the story proposals described below.

1. Open a recording and press **자동 편집**. Describe the film you want or leave the box empty. Choose up to three films and a length, then press **만들기**.
2. After you confirm what is sent, the app transcribes speech on this PC and surveys the whole recording. The first run also downloads typefaces, instrument sounds and a sound classifier (about 130 MB). The survey is encrypted and reused for later films.
3. For each film the AI decides on the story, order, picture, lettering and music, then builds it. A separate conversation that does not know the intent watches the finished film and reviews it. The editor revises, and the better version is kept.
4. Play films in the app or save them with **파일로 저장**. **고치기** makes a revised copy from your note and keeps the earlier film.

Each film takes dozens of AI turns and uses a large share of a subscription allowance. Several films can take hours. Leave the app open and the work continues in the background. The AI cannot listen to audio. It works from transcripts, levels and waveforms, so check names, captions and speech edits before publishing.

### Finish a video and export editing assets

- Use **영상 추가** to select several files and press **자동 편집**. The app considers the full recordings in this project. No brief is required. To choose a subset or specific ranges, use the arrow next to the button.
- Choose **다운로드 후 분석** on first use to download the speech tools. The default on Windows x64 is about 200 MB. The optional NVIDIA package with a larger model is about 1.31 GB. Only the selected audio ranges are transcribed on this PC. The app rechecks short passages for speech masked by noise and for questions preceding a reply. This can take longer on noisy recordings.
- Choose **대사 포함 분석** to share timed dialogue. Long transcripts are excerpted. Check **보내기 전에 대사 확인·수정** to play the original lines by timestamp, correct them or clear lines to exclude them. Choose **대사 제외 분석** to leave out the transcript.
- The app samples the full timeline, then looks for changes in composition, conversations and marked highlights. With an image-capable AI connected, confirmation allows up to 16 contact sheets covering up to 64 moments, timestamps, visual change scores, relative audio levels, brightness, the request and reference article details. Files, audio, separate chat records and marker labels stay local. Personal information visible in the images can be sent.
- Compare complete story proposals in **전체 기획 선택**. Each has a central question and three to five narrative sections leading to an ending. Use a thumbnail or **원본 확인** to inspect supporting footage. **참고 글** lists dates and public sources from YouTube Korea, Know Your Meme and No Film School. Without relevant sources, proposals can rely on the footage alone.
- Choose the story, optionally refine it and press **이 기획으로 편집**. The same AI uses the approved images and dialogue, chosen story and optional note to create the edit. The app checks section order and restores any missing evidence from the selected footage. Find the story under **전체 이야기** and in the exported edit list.
- Planning and assembly use two AI requests. **장면별 AI 연출** is on by default. It sends up to 144 additional moments from the chosen cuts, their dialogue captions, the selected concept and your instructions in one further request to the same AI. It can reframe shots, replay earlier action under the current dialogue, highlight words and arrange music and effects. Cut timing and speech order stay fixed. Choose **현재 컷 그대로 AI 연출** to direct a saved edit. You have 30 minutes to choose. Returning without selecting preserves your previous edit.
- If planning fails or no compatible AI is connected, **PC 분석** offers local cuts based on changes in the picture and sound. This fallback does not interpret spoken words. Use **이대로 편집** on a saved idea to render without another AI call.
- Review the video and its cuts. Adjust sequence, trimming, zoom, focus, speed, transitions, sound, captions or the aspect ratio (original, vertical or square). Automatic analysis accepts up to 16 source ranges. Output supports up to 120 cuts and two hours.
- In dialogue-led stories, the editor looks for questions and answers together and shortens long runs of cutaways. Shots marked to show an action through to its outcome retain their duration. You can specify a preferred length or pace when choosing the story.
- When you include dialogue, the app uses word timing and pauses to adjust cuts and burns speech subtitles into the video. Request no subtitles in your edit brief to omit them. Noise and overlapping voices can affect text and cut timing.
- Speaker labels are automatic. A one-time WeSpeaker download (about 27 MB) lets the app group similar voices within each source range. It checks names against introductions or repeated calls and replies in the transcript. Groups without verified names get a number. Very short or overlapping lines may have no label.
- Voice features stay in memory on this PC. If you include dialogue, the AI receives timed text and speaker numbers local to the video. Expand a cut to change or clear an individual label. The ZIP includes `speakers.srt` when captions have labels.
- **MP4 저장** exports the finished video. Available encoders may require WebM. **에셋 ZIP 저장** includes the finished video, clean retimed clips, stills, edit lists and an OTIO timeline. Source audio, locally synthesized music and effects have separate WAV tracks when used. On-screen captions and titles are included as `captions.srt` and `titles.srt` when present. Complete lines in the edited cuts are exported separately as `dialogue.srt`, retimed to the finished video.
- Unzip with relative paths intact and open `timeline.otio` to edit the assembly. Some transitions appear as dissolves. Refer to the finished film for the look of titles, framing, grading and regional effects. Their parameters are in `edit.json`.
- Edit decisions are encrypted with the project. Rendered media is kept in temporary files during the session and cleaned up on close or cancellation. Files you save remain when an app project is deleted.

## AI connections and function analysis

AI analysis is optional.

1. Add an AI in **설정 → AI 연결 → AI 추가**, then sign in or connect an API key.
2. Query models and assign one in **기능별 AI**. Selections save automatically.
3. In **방송 타임라인 → AI 분석**, review the function, record scope and transmission preview before running.

Selected records go to the assigned CLI/API, and API charges may apply. Pseudonyms do not remove personal information inside the text. The [AI guide](ai-integrations.md) explains connections, group settings and cancellation.

Donation samples included in **후원 요약** (Donation summary) retain their amount, currency, timestamp and text. Review whole-record counts and sampling coverage in the transmission preview.

Analysis questions follow both the character and actual transmission-byte limits. A counter appears near the limit; composition input is not clipped until composition ends. Switching AI mode preserves a draft even if it exceeds the new limit. Saved results retain the AI name used at execution, even after a connection with the same ID is added again.

<details>
<summary>Function assignments, accounts and retained results</summary>

1. Add an AI with **Settings → AI 연결 → AI 추가**. Its connector downloads automatically. Select **다시 시도** after a failed download or **고급 관리** to update an installed connector. Prepare the CLI separately with **다운로드·설치** or **설치 관리 → 설치 찾기** to detect an existing installation.
2. Choose **CLI/API**, then sign in or save an API key. After CLI authentication, **모델 조회하고 계속** retrieves models; the API dialog uses **저장하고 연결 확인**. Save the connection's basic model with **연결 저장**.
3. In **기능별 AI**, assign an overall or group default. Chat analysis includes free-form analysis, question organization and reaction analysis. Broadcast review includes summaries, video editing and highlights. Donation analysis summarizes donations. Changes to AI/model/reasoning dropdowns save automatically. Disable **그룹 따르기** to use an individual setting. Settings apply in the order **individual function → group → overall default**. Choose **AI 사용 안 함** to disable analysis for that scope.
4. Open **방송 타임라인 → AI 분석 → 범위 선택** and [choose one or more broadcasts by title and date](assets/screenshots/ai-scope.png). Optionally filter by platform or expand **날짜·시간**. Click **범위 적용** to apply or **닫기** to discard changes. Review the AI, model, reasoning level, included records and sampling before clicking **분석 실행**. Use **AI 지정하기** to configure a missing connection.
5. Review result usage, available CLI limits and estimated API fees. Running requests can be stopped; saved results can be reopened or deleted.

Each timeline tab retains its selected AI result and reading position when you visit chat statistics and return, even if another broadcast receives a newer result. Starting an analysis here opens that new result. Resizing the window or changing text size keeps the current passage. Copying a visually wrapped long URL preserves only the source text's original line breaks.

Codex, Claude, Grok and Kimi use app-specific login profiles. Antigravity uses the shared PC session only after **PC 로그인 공유** is explicitly enabled. Signed-in CLIs show **로그인 완료**; sign out before switching accounts. Change API keys through **API 키 관리**. CLI subscriptions and API billing are separate.

Analysis defaults to pseudonymous nicknames without public account IDs, while personal information typed into chat remains in the text. The selected records are sent to the assigned CLI/API when you run analysis. This optional analysis is separate from automatic local highlights. See [AI connections](ai-integrations.md) for authentication, settings and transmission behavior, and [data formats](timeline-data.md) for archive details.

</details>

## Tabs and window layout

A tab move is committed only after a successful drop. Forced exit or normal quit before release does not apply the pending move after restart. Cancellation restores only that tab and the moving window's position; option changes and newly opened windows elsewhere remain intact. A failed save keeps the original window's input and allows other tab actions immediately. Moving an inactive tool alone does not close its empty source window.

A window spanning two monitors keeps its saved position and size when the whole window fits their available work areas. If a removed monitor, display gap or taskbar exclusion leaves it outside usable space, it moves to an accessible position and shrinks when necessary. A repeated hidden launch leaves an existing hidden or minimized window unchanged. Ordinary launch requests and the tray's Open action restore the existing window while preserving the active recording.

Failed profile images are retried on the next profile refresh. A new window's automatic profile lookup preserves poll-closing failure notices in existing windows. AI analyses deleted in another window disappear from the list and body when a hidden window is restored.

Click **+** again to close its add-tab menu. Tab out of the menu to close it while retaining your new focus. Escape closes it and returns focus to its trigger.

Use the header **fullscreen** button or **F11** to toggle fullscreen for the current window. The raffle stage also has a fullscreen button. Detached workspaces support it too; **Escape** exits when no dialog is open. The button reflects the current window immediately after entering or leaving fullscreen. Escape that closes a menu keeps fullscreen; the next Escape exits.

Drag tabs to reorder them or drop them on another window's tab strip. Add tools with **+**.

Right-click a tab for:

| Menu | Action |
| --- | --- |
| **새 창에서 보기** | Duplicate the current draft/view in another window |
| **새 탭에서 보기** | Duplicate the current draft/view in a new tab |
| **닫기** | Release that view and its temporary inputs |
| **모두 닫기** | Close tool tabs in the current window |
| **비활성 탭 숨김** | Hide inactive tool placeholders |
| **탑바 숨김** | Show the topbar when hovering over the top of the window |

Recording, collection and running votes/raffles are shared and survive tab closure. Searches, drafts and roulette state remain per tab. Tab layouts and window positions survive restart.

<details>
<summary>Dragging, inactive slots, restoration and screenshots</summary>

Drag a timeline, raffle, number poll, donation poll or roulette tab left/right to reorder it. Pulling one of several loaded tool tabs in that window outside the strip opens a separate window. Dragging that window's last loaded tool tab moves its existing window without creating another one. Inactive slots, Home and Settings do not count as loaded tool tabs. When two or more app windows exist, only the window moving during a tab drag becomes translucent; other windows stay opaque. With one app window, movement stays opaque. Drop a tab onto any other window's strip to transfer it. Original opacity returns after releasing or canceling a drag. Every window has Home, tool creation and a fixed **설정** (Settings) tab. Escape restores the original layout and position. Canceling a tab drag in fullscreen keeps fullscreen; the next Escape exits it. Click the logo to open Home, or drag it to move the whole window.

The tab context menu contains **새 창에서 보기 / 새 탭에서 보기 / 닫기 / 모두 닫기 / 비활성 탭 숨김 / 탑바 숨김**: View in new window, View in new tab, Close, Close all, Hide inactive tabs and Auto-hide topbar. Close all unloads every tool in the current window and restores inactive baseline slots while preserving other windows and fixed Settings. New-window/new-tab commands copy the current draft and view while keeping the original tab. Multiple tabs of the same kind can coexist, with their own inputs and roulette configuration/spin state. The **+** button can add any tool to any window. Escape from its keyboard-opened menu returns focus to **+**; the following Tab reaches **설정**.

When a window has multiple open tabs of the same kind, their labels receive **1, 2…**. Closing or moving tabs so only one remains removes its number automatically.

Every window has a baseline slot for every tool kind. Tools not yet opened, or whose loaded tabs were closed, appear as translucent inactive **+** slots. Transferring a tool also preserves its baseline slot when the source window still has another loaded tool. These slots allocate no tool screen, inputs or timers. Click one or use **+ → 비활성 탭 열기** (Open inactive tab) to load it.

Loaded tabs keep their screen and data when another tab is selected. **닫기 / 모두 닫기** (Close / Close all) releases the affected screens, timers and transient drafts. Other loaded tabs of the same kind remain when closing one tab; closing the last one restores its inactive baseline slot. Docking a window's last loaded tool into another window transfers its data and closes the source window. This also applies to the primary window: the destination becomes the primary window. The consumed source is not recreated on restart.

Hide inactive tabs hides only the translucent baseline indicators and preserves their slot information. This option is saved per window, copied when creating a new window and independently editable afterward.

**탑바 숨김** expands content into the topbar's space. Drag empty space near the top to move the window. Hover at the very top edge to reveal the topbar. Moving away hides it. It stays open while using menus or dragging tabs, including when dragging onto another window's hidden topbar. Clear the option from a revealed tab's context menu to keep it visible. The setting is saved per window, copied to new windows and restored after restart.

Each window's tabs, order, closed state, active tab, hide option and position/size save automatically and restore after restarting. Maximized windows remain maximized after restarting; Restore returns to their last normal size. Quitting in fullscreen restores the last normal window size. Oversized saved bounds shrink to the current monitor's work area, and a work area smaller than the usual minimum also limits the window size. Closing an entire secondary window returns its tabs to the main window. Broadcast recording, chat collection, platform accounts and ongoing polls/recruitment are shared across windows and continue after closing a tab. Saved records and each tab's saved roulette configuration are retained.

![Multiple tabs and the tab context menu](assets/screenshots/workspace-tabs.png)

![Secondary window with timeline, roulette and poll tools](assets/screenshots/workspace-detached.png)

</details>

## Window, tray and data

Adjust text from 95% to 150% in **설정 → 일반 → 화면 테마 → 글자 크기**. Releasing the slider applies the value across windows; it survives restart.

Keep focus on the slider to apply consecutive arrow keys, or use Home/End for its minimum/maximum. Saving a size keeps slider focus and updates other windows.

- Closing a secondary window returns its tabs and active screen to the primary window. An empty secondary window with no loaded tools leaves the primary screen unchanged.
- With the tray enabled, closing the primary window preserves collection. Exit fully through the tray menu.
- With the tray disabled and only the primary window remaining, Close saves and exits.

After a hidden startup, **Streamer Assist 열기** (Open Streamer Assist) in the tray reveals saved secondary windows too. Disabling the tray while every window is hidden also makes the workspace visible again.

Delete records with confirmation in **설정 → 정보·데이터**. End recording, recruitment and votes first. Exported files and external backups remain user-managed.

<details>
<summary>Text size, closing, storage files and deletion scope</summary>

Drag the frameless header to move the window. Custom controls minimize/maximize/close it. Themes persist. App effects and screen transitions play independently of Windows reduced motion. Unnecessary playback pauses while hidden or inactive; the app animation switch controls draw, roulette and winner-celebration effects. Use the slider from 95% to 150% in 5% steps under **설정 → 일반 → 화면 테마 → 글자 크기**. The default is 100%, with a reset button. Dragging previews the percentage; releasing applies it. Arrow keys, Home and End also adjust the value. Text size synchronizes across windows and survives restart. The outer layout stays within the window at the 900 × 650 minimum; long lists scroll inside panels. Larger text adjusts spacing while broadcast status and action buttons remain within the window. The header fullscreen button stays visible and usable at 150%. AI connections show six providers per page with previous/next controls. Long login instructions scroll within the dialog while its footer actions remain visible.

![Settings with 150% text size](assets/screenshots/text-size.png)

- **Secondary window:** closing returns its tabs to the primary window.
- **Tray on:** closing the primary window hides it; collection and timers continue in Electron main. Exit fully through the tray.
- **Tray off:** closing the only remaining primary window saves records and exits. With secondary windows still open, closing the primary window hides it.
- **Startup:** installed EXE builds offer a toggle; MSIX opens Windows Startup Apps settings. Development does not change Windows startup.

Records are encrypted in `records.enc` and YouTube/Twitch tokens in `accounts.enc` using Windows DPAPI, under `userData` (typically `%APPDATA%/streamer-assist`). Preferences and roulette entries are local configuration; Markdown/JSON/JSONL exports are ordinary files.

Recording metadata, markers and participation results are saved in `records.enc`; original chat/donation/profile/viewer events live under `timeline-data/<broadcast UUID>/`. The latest-100-session retention limit is removed. Live reaction detection maintains exact 10/70-second counts incrementally. Raw batches use AES-256-GCM with a DPAPI-protected profile key; participant profiles are encrypted in disk-backed indexes. Read caches are bounded while original events remain available. Legacy plaintext metadata migrates after encrypted saving succeeds.

Inputs saved in the encrypted receipt queue restore both their originals and participation in the same round after restarting. Ending their recording does not discard inputs received before the deadline of a still-active vote or recruitment. Late inputs and inputs from other rounds do not enter the result. The queue is removed only after originals and participation results are saved; a failed save retains recovery files for retry.

The record-save failure message clears when a retry actually finishes saving. It remains while the data is still unsaved or a retry fails again.

**설정 → 정보·데이터** provides the bundled privacy policy, demo instructions and confirmed deletion. End recording/recruitment/votes before deleting. Deletion removes records and encrypted recovery copies, preserving account connections and settings. Disconnect YouTube separately; revoke permissions through Google's connected-app settings if needed.

</details>

## Platforms and limits

- **CHZZK:** unofficial public read-only chat; login-restricted streams are unsupported. A restricted broadcast does not receive repeated token requests. A confirmed end followed by a broadcast, or a different broadcast/room, allows another public connection attempt.
- **YouTube:** requires the broadcast channel owner's authorization and an active broadcast.
- **Twitch:** chat highlights, number votes and subscriber/founder raffles; native polls and Bits donation voting are unsupported.

Automated checks use simulated responses. Real authentication, stream reception and paid events need additional live-platform validation.

<details>
<summary>Collection/authentication protocols and verification scope</summary>

- CHZZK uses an unofficial, read-only public-chat protocol. Login-restricted streams are unsupported and upstream changes can interrupt connection. Channel changes/disconnections are checked periodically; temporary anonymous read credentials stay in memory.
- YouTube prefers the official streaming API; the regular-request fallback respects `pollingIntervalMillis`. Rate-limited requests wait for the longer of the seconds/HTTP-date `Retry-After` hint and the existing backoff, then retry the same position. Messages authored before the initial connection stay historical; new messages authored while its first response is pending can participate. OAuth requests `youtube.force-ssl` with PKCE and a temporary loopback callback on `127.0.0.1`, which closes after login.
- Twitch uses official EventSub WebSockets with `user:read:chat`. Reconnects retain deduplication; messages originating in other channels during Shared Chat are excluded. Bits messages are archived as donation events with the BITS unit; Bits donation voting and Twitch native polls are not enabled.
- Hidden CHZZK messages are not collected. Available historical chat is archived with original times and a historical flag; it is excluded from live burst detection and voting. Anonymous CHZZK donations and YouTube paid stickers can be archived without becoming donation votes.
- Automated checks use mock responses, a local Twitch EventSub socket and isolated profiles. Real YouTube/Twitch login, live chat/native polls and paid donation reception require validation in a broadcast environment before production release.
- CI installation checks are not Microsoft certification; see [Store setup](store-setup.en.md).

</details>


## Post-broadcast chat collection

Capture mode and automatic post-broadcast analysis are saved independently, preserving each window's edits and both choices across app restarts.

In **Settings → Broadcast recording**, choose live archive, live raw archive with later analysis, or live participation with later replay collection. The choice applies to the next session. After ending, use **Timeline → Replay collection** to discover matched broadcasts or add VOD URLs one at a time. Import available chat, pause/retry and optionally compute statistics/highlights. Adjust video start time when necessary. Helper downloads are optional/app-local; videos are not downloaded. Missing/deleted/restricted replay chat cannot be reconstructed. See [data format and limits](timeline-data.md).

Manually added videos remain when discovery finds nothing or another video is added during the search. If one platform lookup fails, matching videos from the other platform remain usable and the failed platform is identified in collection status. Video selections and inputs belong to each broadcast and survive a visit to AI analysis or another view. Switching broadcasts or starting a newer search discards the older search's late response.

When one broadcast was recorded in multiple segments, videos found with **연결된 방송에서 찾기** are collected into their respective recording intervals. Gaps with recording off are excluded. Pre-recording history is kept once in the first segment. A single recording and manually added video URLs retain full-video collection.

Rediscover and collect an older duplicated segment to remove out-of-range originals, orphan profiles and stale highlights. A manually added video retains its full-video scope after discovery; remove its row before rediscovering if it should follow the recording intervals instead.

A recording without a channel to search does not repeatedly reserve empty lookups. Add a video URL directly instead. CHZZK collection works even without a connected Twitch account. When scheduled collection starts, the video list follows the actual video being collected.

**Collection speed** survives reserved retries and app restarts. App-managed video-list, CHZZK video-detail and chat requests share the interval; TwitchDownloaderCLI's internal transfers are separate. **Pause** preserves a page being saved and does not start new statistical analysis.

Collection status shows when the server requires a wait. Pausing and changing speed before resuming retains the remaining server wait during the app run. A collection waiting for an independently started helper download can also pause; quitting the app cancels remaining downloads.

Collection status shows separate **chat** and **donation** counts, including older completed jobs when opened. Explicitly collecting an older CHZZK job repairs identifiable duplicates and hidden originals; a page with unresolvable message times is not skipped as complete. TwitchDownloader Bits estimates remain chat metadata rather than verified donations. Hover over the original chat text or inspect JSONL to see the estimate.

Dates deleted inside the app stay excluded during ordinary collection, shown as **삭제 날짜 제외**. Use **삭제 날짜 재수집** to explicitly rescan the selected videos from the beginning and restore available originals. Retained chat and donations are not duplicated.

Analyzing saved records after a partial import failure preserves that collection failure and its error. **Import chat** resumes from the saved cursor. New job buttons are disabled while another window collects or analyzes; a rejected start does not post a global warning in the active window.

An interrupted response body retries the same page a bounded number of times. CHZZK video-detail or chat HTTP 404 schedules retries only within 24 hours after the broadcast ends; permission failures are not automatically repeated. **Pause** also cancels retry waits while retaining saved originals and the cursor.

Twitch rereads the downloaded JSON and compares message IDs, so remote deletion of earlier rows cannot hide an unread suffix. Explicit **Import chat** also revalidates a completion from the older row-count method once. Restarting the app alone does not redownload those videos.

While a recording defers analysis, **Chat statistics** shows **분석 대기** (Analysis pending) and the number of stored messages. Uncomputed reactions use ‘—’, and expressions appear once calculated. After the recording ends, opening statistics computes and displays the actual results.

## References

Participation rules were informed by [CHZZK VOTE](https://github.com/WisdomIT/chzzk-vote), including its [vote parser](https://github.com/WisdomIT/chzzk-vote/blob/master/lib/vote.ts) and [result logic](https://github.com/WisdomIT/chzzk-vote/blob/master/app/%28main%29/vote/_views/Running.tsx). The public chat protocol was informed by [kimcore/chzzk](https://github.com/kimcore/chzzk). Streamer Assist does not connect through the reference voting site.
