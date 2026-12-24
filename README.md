<div align="center">
  <img src="docs/assets/logo.svg" width="80" height="80" alt="Streamer Assist logo">
  <h1>Streamer Assist</h1>
  <p>A Windows app for recording stream chat and running viewer raffles, votes and roulette on CHZZK, YouTube and Twitch.</p>
  <p>
    <a href="https://github.com/yechankun/streamer-assist/actions/workflows/ci.yml"><img src="https://github.com/yechankun/streamer-assist/actions/workflows/ci.yml/badge.svg?branch=main" alt="Windows CI"></a>
    <img src="https://img.shields.io/badge/platform-Windows_x64-0078D4?style=flat" alt="Windows x64">
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-00c78c?style=flat" alt="MIT license"></a>
  </p>
  <p><strong>English</strong> · <a href="README.ko.md">한국어</a></p>
  <p><a href="#get-started">Get started</a> · <a href="#screenshots">Screenshots</a> · <a href="docs/user-guide.md">User guide</a></p>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/live-poll-light.png">
    <img src="docs/assets/screenshots/live-poll.png" width="1080" alt="Live number vote showing the chat command and vote count for each of four games">
  </picture>
  <p><sub>Captured in v0.4.17 with sample data. The app interface is Korean.</sub></p>
</div>

## Features

- **Record your broadcast** — Keep chat, supported donations and viewer samples, and mark moments with a keyboard shortcut.
- **Involve your viewers** — Run viewer raffles, number votes, supported donation votes and weighted roulette.
- **[Split your workspace](docs/user-guide.md#windows-and-chat)** — Keep a raffle open while you check the timeline in another window.
- **Review the stream** — Search chat and inspect activity. Optionally analyze selected records with a connected AI.
- **[Edit videos](docs/user-guide.md#automatic-video-editing-and-ideas)** — Make short films with different stories and styles from one broadcast. The AI surveys the whole recording, sets a concept and creates the picture, lettering and music. You can also export individual clips, audio, subtitles and an editable timeline.

Arrange tools across tabs and windows, and adjust text size to suit your screen.

Use fullscreen with F11 or the toolbar button. Raffle names flow by their individual lengths with platform icons and −/+ size controls. Click a viewer to follow their public chat. The roster speaker saves automatic reading of viewer and winner messages; chat-window speakers share that saved setting. The optional face icon presents the winner as a modular pixel character with coordinated colors, speech bubbles and a subtle breathing idle; your choice is saved. Control slot-reel, roulette and winner-celebration effects under **설정 → 일반 → 추첨·룰렛 연출**. With speech enabled, the viewer and winner dialogs wait about 0.8 seconds, read the last displayed message once, then read incoming chat. After recruitment closes, resume with the same roster or reset the raffle. See the [v0.4.17 release notes](docs/releases/v0.4.17.md).


Choose live archive, deferred analysis or post-broadcast replay collection in **Settings → Broadcast recording**. Available Twitch/CHZZK replay chat can be merged per video. YouTube retains originals received through the official live API in every mode; full ended-chat collection is unavailable. Live viewer samples and participation remain independent. See [capture modes and official post-broadcast retrieval limits](docs/timeline-data.md).

## Get started

Use **Windows 10/11 x64**. Find installers and changes for each version in [GitHub releases](https://github.com/yechankun/streamer-assist/releases/latest). This is a development preview.

Try the tools without connecting an account:

1. Turn on **설정 → 일반 → 테스트 채팅** (Settings → General → Test chat).
2. Start a **시청자 추첨** (viewer raffle), **숫자 투표** (number vote) or **도네 투표** (donation vote). To spin a roulette wheel, just enter its items.

Test chat generates sample messages without payments or real poll publication. For a real broadcast, use **설정 → 플랫폼 연결**. Continue with the [user guide](docs/user-guide.md).

<details>
<summary>Run from source</summary>

Node.js 22 or later is required.

```powershell
git clone https://github.com/yechankun/streamer-assist.git
cd streamer-assist
npm ci
npm run dev
```

See the [development guide](docs/development.md) for builds, tests and OAuth setup.

</details>

## Screenshots

Click a picture for full resolution. All screens use synthetic data.

### Open the timeline in a separate window

Right-click the **방송 타임라인** tab and select **새 창에서 보기**. Keep a raffle, vote or wheel in the original window and use the second window to add markers or review the stream.

| Viewer raffle | Broadcast timeline |
| --- | --- |
| ![Raffle participants](docs/assets/screenshots/viewer-raffle.png) | ![Viewer counts and timeline markers](docs/assets/screenshots/timeline.png) |

### Winner celebration

Celebrate with fireworks and drifting confetti, then follow the winner's chat in the result dialog.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/demos/winner-celebration.png">
  <img src="docs/assets/demos/winner-celebration.gif" width="960" height="600" alt="Raffle winner celebration with fireworks, confetti and the winner's chat">
</picture>

*Recorded in v0.4.17 with sample chat.*

<table>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/timeline-ready.png"><img src="docs/assets/screenshots/timeline-ready.png" alt="Broadcast detection status and start recording button"></a><br><strong>Before the stream</strong><br>Check detection or start a recording manually.</td>
    <td width="50%"><a href="docs/assets/screenshots/viewer-raffle.png"><img src="docs/assets/screenshots/viewer-raffle.png" alt="Viewer recruitment and raffle result"></a><br><strong>Viewer raffle</strong><br>Draw a participant from chat.</td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/poll-result.png"><img src="docs/assets/screenshots/poll-result.png" alt="Minecraft in first place with 384 votes"></a><br><strong>Final standings</strong><br>See the ranking and totals when counting is complete.</td>
    <td width="50%"><a href="docs/assets/screenshots/roulette.png"><img src="docs/assets/screenshots/roulette.png" alt="Weighted roulette choices and probabilities"></a><br><strong>Weighted roulette</strong><br>Spin your own entries or import an ended vote.</td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/donation-vote.png"><img src="docs/assets/screenshots/donation-vote.png" alt="Donation commands and the totals for each choice"></a><br><strong>Donation vote</strong><br>Viewers enter the command beside their choice in a donation message.</td>
    <td width="50%"><a href="docs/assets/screenshots/ai-analysis.png"><img src="docs/assets/screenshots/ai-analysis.png" alt="A viewer-reaction question beside a saved analysis result"></a><br><strong>AI analysis</strong><br><a href="docs/assets/screenshots/ai-scope.png">Select broadcasts by title and date</a>, ask one question across them and revisit saved answers.</td>
  </tr>
  <tr>
    <td width="50%"><a href="docs/assets/screenshots/video-workspace.png"><img src="docs/assets/screenshots/video-workspace.png" alt="Choose a video range"></a><br><strong>Choose a video range</strong><br>Check broadcast time and select stills from a sample recording.</td>
    <td width="50%"><a href="docs/assets/screenshots/video-ideas.png"><img src="docs/assets/screenshots/video-ideas.png" alt="Timed editing ideas"></a><br><strong>Timed editing ideas</strong><br>Select a timestamp in the sample response to revisit the scene.</td>
  </tr>
</table>

[More chat, AI, tab and settings screens](docs/assets/screenshots/README.md)

<a id="data-and-platform-notes"></a>

## Before you use it

- Open your own recording for video review. With your approval, video analysis sends up to 16 images, timestamps, your request and an optional excerpt from a previous answer. Speech is transcribed locally. You can review, edit or exclude the text before sending. Automatic editing can include up to 64 moments, visual change scores, relative audio levels, brightness, public article details and your chosen direction in two AI requests. Optional shot direction sends up to 144 new frames from the chosen cuts, their dialogue captions and your direction to the same AI in one extra request. Film making with a Claude or Codex CLI sends stills from the whole recording, the transcript, sound measurements and frames of the finished film over many requests after one confirmation. The app does not record or upload video or audio files.
- Donation voting uses supported CHZZK and YouTube messages. Twitch native polls and Bits donation voting are unsupported.
- Archives are encrypted on your PC. Exports are ordinary files. Running optional AI analysis sends the selected records to the assigned external CLI/API.

See the [user guide](docs/user-guide.md#platforms-and-limits) for connection requirements and data controls.

## Documentation

| What you want to do | Guide |
| --- | --- |
| Connect a stream and use the tools | [User guide](docs/user-guide.md) |
| Connect an AI and analyze chat | [AI guide](docs/ai-integrations.md) · [Connection settings](docs/assets/screenshots/ai-connection.png) |
| Run, test or build the source | [Development](docs/development.md) |

[All documentation](docs/README.md) · [Privacy policy](docs/privacy.en.html)

## Contributing and license

[Feedback and issues](https://github.com/yechankun/streamer-assist/issues) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

An independent open-source project, unaffiliated with NAVER/CHZZK, YouTube or Twitch.
