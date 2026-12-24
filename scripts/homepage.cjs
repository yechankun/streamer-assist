const fs = require("node:fs");
const path = require("node:path");
const { xml: escape } = require("./store-config.cjs");
const { siteConfig } = require("./site-config.cjs");
const { alternateLinks, websiteStructuredData } = require("./site-seo.cjs");

function homePage(english, publicUrl) {
  const captureVersion = "0.4.17";
  const t = (ko, en) => english ? en : ko;
  const privacy = english ? "privacy.en.html" : "privacy.html";
  const guide = "https://github.com/yechankun/streamer-assist/blob/main/docs/" + (english ? "user-guide.md" : "user-guide.ko.md");
  const description = t("치지직·YouTube·Twitch 채팅을 기록하고, 시청자 추첨·투표·룰렛을 진행하세요. PC의 녹화본에서 장면을 골라 AI로 편집 아이디어를 얻을 수 있습니다.", "Archive chat and run raffles, polls and roulette on Windows for CHZZK, YouTube and Twitch. Review your recording and get AI editing ideas from selected stills.");
  const pageUrl = publicUrl + (english ? "index.en.html" : "");
  const shareTitle = "Streamer Assist — " + t("방송 기록과 시청자 참여", "Broadcast archives and audience tools");
  const shareImage = publicUrl + "assets/" + (english ? "social-preview.en.png" : "social-preview.png");
  const imageAlt = t("Streamer Assist 로고, 방송 기록과 시청자 참여 소개, 치지직·YouTube·Twitch", "Streamer Assist logo, broadcast archives and audience tools, CHZZK, YouTube and Twitch");
  const features = [
    ["01", t("방송의 순간을 기록", "Keep the moments"), t("방송 타임라인에 단축키로 마커를 남기고, 시청자 수와 채팅 반응을 함께 돌아봅니다. 영상·음성을 녹화하는 앱은 아닙니다.", "Mark broadcast moments with a shortcut, then review viewer samples and chat reactions. The app does not record video or audio.")],
    ["02", t("시청자와 함께 진행", "Bring viewers into the stream"), t("채팅 참여자 추첨, 숫자 투표, 지원되는 후원 메시지 투표와 가중치 룰렛을 사용합니다. 투표 종료 타이머도 설정할 수 있습니다.", "Run chat-based raffles, number votes, votes from supported donation messages and weighted roulette. Set an optional closing timer for votes.")],
    ["03", t("채팅을 찾고 분석", "Find and understand chat"), t("날짜·플랫폼별로 기록을 검색하고 로컬 통계를 확인합니다. Twitch·치지직의 제공되는 다시보기 채팅을 가져올 수 있으며 YouTube는 방송 중 저장한 공식 API 원본을 분석합니다.", "Search archives by date and platform, inspect local statistics, and import available Twitch/CHZZK replay chat. YouTube uses official API originals recorded during the stream.")],
    ["04", t("내 방송에 맞는 배치", "A workspace that fits"), t("도구를 여러 탭·창으로 나누고 배치를 복원합니다. 다크·라이트 테마, 글자 크기와 단축키를 조절할 수 있습니다.", "Arrange tools in tabs and separate windows, restore layouts, and adjust themes, text size and keyboard shortcuts.")],
  ];
  const featureCards = features.map(([number, title, text]) => `<article class="feature"><span class="feature-number">${number}</span><h3>${escape(title)}</h3><p>${escape(text)}</p></article>`).join("\n");
  const steps = [
    [t("설치하고 체험하세요", "Install and try it"), t("Windows 10/11 x64에서 실행합니다. 설정의 테스트 채팅으로 실제 계정이나 결제 없이 주요 도구를 체험할 수 있습니다.", "Run on Windows 10/11 x64. Generated test chat lets you try the main tools without connecting an account or making a payment.")],
    [t("방송 플랫폼을 연결하세요", "Connect your platform"), t("설정 → 플랫폼 연결에서 치지직 채널을 추가하거나 YouTube·Twitch 계정을 연결합니다. 실제 수신에는 플랫폼 권한과 지원되는 방송이 필요합니다.", "In Settings → Platform connections, add a CHZZK channel or connect YouTube/Twitch. Real reception requires platform permissions and a supported broadcast.")],
    [t("추첨과 투표를 시작하세요", "Start a raffle or poll"), t("방송 채팅이 연결되면 추첨과 투표를 열 수 있습니다. 채팅과 하이라이트를 보관하려면 타임라인에서 방송 기록을 켜세요.", "Once live chat connects, open a raffle or poll. To save chat and highlights, turn on recording in the timeline.")],
  ].map(([title, text], index) => `<li><span class="step-number">${index + 1}</span><div><h3>${escape(title)}</h3><p>${escape(text)}</p></div></li>`).join("\n");
  const platformCards = [
    [t("치지직", "CHZZK"), t("공개 채널 주소 또는 ID로 연결합니다. 공개 방송의 채팅을 읽어 기록·추첨·숫자 투표와 지원되는 치즈 후원 투표에 사용합니다. 비공식 읽기 방식을 사용하며 로그인 제한 방송은 지원하지 않습니다.", "Connect with a public channel URL or ID. Public chat supports archives, raffles, number votes and supported Cheese donation votes. The app uses an unofficial read-only connection and does not support login-restricted streams.")],
    ["YouTube", t("Google에서 방송 채널 계정의 접근을 승인해 연결합니다. 활성 방송의 채팅·지원되는 슈퍼챗을 기록·추첨·투표에 사용하고, 지원되는 YouTube 기본 실시간 투표를 연동합니다.", "Connect by authorizing your broadcast channel account with Google. Active live chat and supported Super Chat messages support archives, raffles and votes, including supported native YouTube live polls.")],
    ["Twitch", t("Twitch에서 방송 계정의 채팅 읽기 접근을 승인해 연결합니다. 채팅 기록·하이라이트·숫자 투표와 구독자 추첨을 지원합니다. Bits 후원 투표와 Twitch 기본 투표는 아직 지원하지 않습니다.", "Connect by authorizing chat-read access with your broadcast account on Twitch. Use chat archives, highlights, number votes and subscriber raffles. Bits donation voting and native Twitch polls are not yet supported.")],
  ].map(([name, text]) => `<article class="data-card"><h3>${escape(name)}</h3><p>${escape(text)}</p></article>`).join("\n");
  return `<!doctype html>
<html lang="${english ? "en" : "ko"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escape(description)}">
  <meta name="theme-color" content="#101413">
  <link rel="canonical" href="${pageUrl}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Streamer Assist">
  <meta property="og:title" content="${escape(shareTitle)}">
  <meta property="og:description" content="${escape(description)}">
  <meta property="og:url" content="${pageUrl}">
  <meta property="og:locale" content="${english ? 'en_US' : 'ko_KR'}">
  <meta property="og:locale:alternate" content="${english ? 'ko_KR' : 'en_US'}">
  <meta property="og:image" content="${shareImage}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escape(imageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escape(shareTitle)}">
  <meta name="twitter:description" content="${escape(description)}">
  <meta name="twitter:image" content="${shareImage}">
  <meta name="twitter:image:alt" content="${escape(imageAlt)}">
  <title>Streamer Assist — ${t("방송 기록과 시청자 참여", "Broadcast archives and audience tools")}</title>
  <link rel="icon" href="assets/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/homepage.css">
  ${alternateLinks(publicUrl, "", "index.en.html")}
  <script type="application/ld+json">${websiteStructuredData(publicUrl)}</script>
</head>
<body>
  <a class="skip-link" href="#main">${t("본문으로 이동", "Skip to content")}</a>
  <header class="site-header wrap">
    <a class="brand" href="${english ? "index.en.html" : "./"}" aria-label="Streamer Assist ${t("홈", "home")}"><img src="assets/logo.svg" width="38" height="38" alt=""><span>Streamer Assist</span></a>
    <nav aria-label="${t("주 메뉴", "Main navigation")}">
      <a href="#features">${t("기능", "Features")}</a><a href="#platforms">${t("플랫폼", "Platforms")}</a><a href="#support">${t("지원", "Support")}</a>
      <a class="language-link" href="${english ? "./" : "index.en.html"}" lang="${english ? "ko" : "en"}">${t("English", "한국어")}</a>
    </nav>
  </header>
  <main id="main" class="wrap">
    <section class="hero" aria-labelledby="hero-title">
      <div class="eyebrow"><span class="status-dot"></span>Windows 10 / 11 · x64 · ${t("오픈소스", "Open source")}</div>
      <h1 id="hero-title">${t("방송 기록과 시청자 참여,<br>하나의 워크스페이스에서.", "Your broadcast moments.<br>Your audience, together.")}</h1>
      <p class="hero-description">${escape(description)}</p>
      <div class="actions"><a class="button primary" href="https://apps.microsoft.com/detail/9PKRWHZ2CWBG">${t("Microsoft Store에서 받기", "Get it from Microsoft Store")} <span aria-hidden="true">↗</span></a><a class="button secondary" href="https://github.com/yechankun/streamer-assist/releases/latest">${t("GitHub 릴리즈", "GitHub releases")} <span aria-hidden="true">↗</span></a></div>
      <p class="hero-note">${t("현재 앱 화면 언어는 한국어입니다. 설치 파일과 변경 내역은 릴리즈에서 확인하세요.", "The app interface is currently Korean. Find installers and version details in the releases.")}</p>
      <figure class="app-preview"><div class="preview-label"><span class="status-dot"></span>${t("실시간 숫자 투표", "Live number vote")} <span>${t("샘플 방송", "Sample stream")}</span></div><img src="assets/screenshots/live-poll.png" width="1280" height="800" alt="${t("네 게임의 채팅 명령어와 총 800표의 실시간 득표 현황", "Four game choices with their chat commands and live counts from 800 votes")}" fetchpriority="high"><figcaption>${t("시청자는 각 게임 옆에 표시된 명령어로 투표합니다. 샘플 방송 화면입니다.", "Viewers vote with the command beside each game. Captured with sample broadcast data.")}</figcaption></figure>
    </section>
    <section id="features" class="section" aria-labelledby="features-title"><div class="section-heading"><p class="eyebrow">${t("방송 전부터, 방송이 끝난 뒤까지", "Before, during and after the stream")}</p><h2 id="features-title">${t("필요한 도구를 한곳에.", "The tools you need, in one place.")}</h2></div><div class="feature-grid">${featureCards}</div>
      <div class="screen-pair">
        <figure class="app-preview"><a href="assets/screenshots/timeline-ready.png"><img src="assets/screenshots/timeline-ready.png" width="1280" height="800" loading="lazy" alt="${t("방송 감지 상태와 기록 시작 버튼이 보이는 방송 전 타임라인", "Pre-stream timeline with broadcast detection and the start recording button")}"></a><figcaption>${t("방송 전 타임라인", "Before the stream")}</figcaption></figure>
        <figure class="app-preview"><a href="assets/screenshots/ai-analysis.png"><img src="assets/screenshots/ai-analysis.png" width="1280" height="800" loading="lazy" alt="${t("분석 질문 옆에 저장된 시청자 반응 분석 결과가 열린 화면", "A question about viewer reactions alongside a saved analysis result")}"></a><figcaption>${t("AI 분석 결과", "Saved AI analysis")} · <a href="assets/screenshots/ai-scope.png">${t("여러 방송 선택하기", "Select multiple broadcasts")}</a></figcaption></figure>
      </div>
    </section>
    <section id="video" class="section" aria-labelledby="video-title">
      <div class="section-heading"><p class="eyebrow">${t("영상 편집", "Video editing")}</p>
        <h2 id="video-title">${t("방송 하나로 영상을 만드세요.", "Turn one broadcast into films.")}</h2>
        <p>${t("AI가 방송 전체를 보고 요즘 편집 흐름을 찾아본 뒤 어울리는 컨셉을 제안합니다. 고르면 이야기, 화면, 자막, 음악까지 만들어 완성합니다. Claude 또는 Codex 로그인이 필요합니다.", "The AI watches the whole broadcast, looks up how such videos are edited now and proposes concepts that suit it. Pick one and it makes the finished film, from story and picture to lettering and music. Requires a Claude or Codex sign-in.")}</p>
      </div>
      <div class="screen-pair">
        <figure class="app-preview"><a href="assets/screenshots/video-concepts.png"><img src="assets/screenshots/video-concepts.png" width="1280" height="800" loading="lazy" alt="${t("장면 세 컷과 소개, 편집 방향이 적힌 영상 컨셉 카드", "Film concept cards with three scenes, a pitch and the editing approach")}"></a><figcaption>${t("컨셉 고르기 · 예시 답변", "Pick a concept · sample answer")}</figcaption></figure>
        <figure class="app-preview"><a href="assets/screenshots/video-source.png"><img src="assets/screenshots/video-source.png" width="1280" height="800" loading="lazy" alt="${t("방송 시각에 맞춰 재생하는 원본과 메모", "Source recording aligned with the broadcast clock, with notes")}"></a><figcaption>${t("원본과 메모 · 예시 영상", "Source and notes · sample footage")}</figcaption></figure>
      </div>
    </section>
    <section id="workspace" class="section" aria-labelledby="workspace-title">
      <div class="section-heading"><p class="eyebrow">${t("창 분리", "Separate windows")}</p>
        <h2 id="workspace-title">${t("한쪽에서는 추첨하고, 다른 쪽에서는 기록하세요", "Run a raffle and keep the timeline in reach")}</h2>
        <p>${t("방송 타임라인 탭을 우클릭해 ‘새 창에서 보기’를 선택하세요. 추첨 화면을 그대로 두고 다른 창에서 마커를 남기거나 채팅을 찾을 수 있습니다.", "Right-click the timeline tab and choose ‘새 창에서 보기’. Add markers or find messages in the new window while the raffle stays open.")}</p>
      </div>
      <div class="screen-pair">
        <figure class="app-preview"><a href="assets/screenshots/viewer-raffle.png"><img src="assets/screenshots/viewer-raffle.png" width="1280" height="800" loading="lazy" alt="${t("추첨 조건과 참여자 명단", "Raffle rules and participants")}"></a><figcaption>${t("시청자 추첨", "Viewer raffle")}</figcaption></figure>
        <figure class="app-preview"><a href="assets/screenshots/timeline.png"><img src="assets/screenshots/timeline.png" width="1280" height="800" loading="lazy" alt="${t("방송 중 시청자 수와 마커", "Live viewer counts and markers")}"></a><figcaption>${t("방송 타임라인", "Broadcast timeline")}</figcaption></figure>
      </div>
    </section>
    <section id="winner-preview" class="section" aria-labelledby="winner-preview-title">
      <div class="section-heading"><p class="eyebrow">${t("시청자 추첨", "Viewer raffle")}</p><h2 id="winner-preview-title">${t("당첨 순간을 함께 즐겨요.", "Celebrate the winning moment.")}</h2><p>${t("폭죽과 흩날리는 색종이로 축하하고, 결과 창에서 당첨자의 채팅 반응을 이어 봅니다.", "Celebrate with fireworks and drifting confetti, then follow the winner's chat in the result dialog.")}</p></div>
      <figure class="app-preview raffle-preview">
        <div class="preview-label"><span class="status-dot"></span>Streamer Assist <span>${t("추첨 결과", "Raffle result")}</span></div>
        <picture><source media="(prefers-reduced-motion: reduce)" srcset="assets/demos/winner-celebration.png"><img src="assets/demos/winner-celebration.gif" width="960" height="600" loading="lazy" decoding="async" alt="${t("폭죽·색종이와 당첨자의 채팅이 표시되는 시청자 추첨 결과", "Raffle winner celebration with fireworks, confetti and the winner's chat")}"></picture>
        <figcaption>${t("v" + captureVersion + "에서 샘플 채팅으로 촬영했습니다.", "Recorded in v" + captureVersion + " with sample chat.")}</figcaption>
      </figure>
      <figure class="app-preview raffle-preview">
        <div class="preview-label"><span class="status-dot"></span>Streamer Assist <span>${t("선택형 픽셀 캐릭터", "Optional pixel character")}</span></div>
        <img src="assets/screenshots/winner-character.png" width="1280" height="800" loading="lazy" decoding="async" alt="${t("의상과 색상을 조합한 픽셀 캐릭터 옆에 당첨자의 채팅이 말풍선으로 표시되는 화면", "A modular pixel character alongside the winner's chat in speech bubbles")}">
        <figcaption>${t("명단의 얼굴 아이콘을 켜면 당첨자의 채팅이 캐릭터 옆 말풍선에 표시됩니다.", "Turn on the face icon in the roster to show the winner’s messages beside their character.")}</figcaption>
      </figure>
    </section>
    <section class="section getting-started" aria-labelledby="start-title"><div><p class="eyebrow">${t("시작하기", "Getting started")}</p><h2 id="start-title">${t("연결 없이 먼저<br>체험해 보세요.", "Try the tools.<br>Then connect your stream.")}</h2><a class="inline-link" href="${guide}">${t("사용 가이드 읽기", "Read the user guide")} <span aria-hidden="true">↗</span></a></div><ol class="steps">${steps}</ol></section>
    <section id="platforms" class="section" aria-labelledby="platforms-title"><span id="youtube"></span><div class="section-heading"><p class="eyebrow">CHZZK · YouTube · Twitch</p><h2 id="platforms-title">${t("플랫폼 연결과 데이터 사용.", "Platform connections and data use.")}</h2><p>${t("방송하는 플랫폼을 연결해 채팅을 기록하고 시청자와 함께 진행하세요. 연결 방식과 제공되는 기능은 플랫폼마다 다릅니다.", "Connect the platforms you stream on to archive chat and involve your audience. Connection methods and available features vary by platform.")}</p></div>
      <div class="data-grid platform-grid">${platformCards}</div>
      <h3 class="connection-heading">${t("계정 연결과 기록 처리", "Account connections and records")}</h3>
      <div class="data-grid"><article class="data-card"><h3>${t("연결은 사용자가 승인", "Connections you authorize")}</h3><p>${t("YouTube는 Google, Twitch는 Twitch의 동의 화면을 기본 브라우저에서 열어 승인합니다. 앱에 플랫폼 비밀번호를 입력하지 않습니다. 치지직은 공개 채널 주소나 ID로 연결합니다.", "Authorize YouTube on Google's consent screen and Twitch on Twitch's consent screen in your browser. You do not enter platform passwords into the app. CHZZK connects with a public channel URL or ID.")}</p></article><article class="data-card"><h3>${t("이 PC에 보관하는 기록", "Records stored on this PC")}</h3><p>${t("플랫폼 채널 정보와 연결 토큰, 방송·채팅 기록은 이 PC의 앱 프로필에서 관리합니다. 연결 토큰과 원본 기록은 암호화해 보관하며 개발자가 운영하는 애플리케이션 서버로 보내지 않습니다.", "Platform channel details, connection tokens and broadcast/chat records are managed in the app profile on this PC. Connection tokens and original archives are encrypted and are not sent to a developer-operated application server.")}</p></article><article class="data-card"><h3>${t("연결 해제와 데이터 삭제", "Disconnect and delete")}</h3><p>${t("앱 설정에서 플랫폼 연결을 해제하고 저장된 기록을 삭제할 수 있습니다. Google·Twitch 계정의 연결된 앱 관리에서도 승인한 권한을 철회할 수 있습니다. 직접 내보낸 파일은 사용자가 관리합니다.", "Disconnect platforms and delete saved records in the app. You can also revoke authorized access in your Google or Twitch account's connected-app settings. You manage files that you export separately.")}</p></article></div>
      <details class="permission-details"><summary>${t("플랫폼별 인증과 권한", "Platform authentication and permissions")}</summary><p>${t("치지직은 별도 계정 로그인 없이 공개 채팅을 읽습니다. YouTube와 Twitch는 사용자가 브라우저에서 승인한 접근·갱신 토큰으로 연결하며, 앱 설정에서 연결을 해제할 수 있습니다.", "CHZZK public chat is read without a separate account sign-in. YouTube and Twitch use access/refresh tokens from authorization you grant in your browser; disconnect them in the app settings.")}</p><p>${t("YouTube 연결에는 Google의 youtube.force-ssl 권한을 요청합니다. 연결한 방송 채널과 활성 방송을 조회하고 채팅 수신·지원되는 투표 연동에 사용합니다. Google 동의 화면의 접근 범위를 확인하고 승인하세요. Google API 데이터의 처리 내용은 개인정보처리방침에서 확인할 수 있습니다.", "YouTube connections request Google's youtube.force-ssl permission for connected-channel and active-broadcast lookup, chat reception and supported poll integration. Review and approve the access on Google's consent screen. The privacy policy explains how Google API data is handled.")}</p><p>${t("Twitch는 브라우저에서 채팅 읽기 접근을 승인하고, 승인된 계정의 채널에 연결합니다. 사용자가 연결을 취소하거나 Twitch에서 권한을 철회할 수 있습니다.", "Authorize Twitch chat-read access in your browser to connect the approved account's channel. You can cancel the connection or revoke authorization on Twitch.")}</p></details>
      <details class="permission-details"><summary>${t("선택적 AI 분석과 데이터 전송", "Optional AI analysis and data transmission")}</summary><p>${t("외부 AI 분석은 선택 사항입니다. 사용자가 서비스를 연결하고 기록 범위와 요청을 선택해 실행할 때 해당 외부 서비스로 기록과 요청을 전송합니다. AI 서비스의 처리·보관·요금은 각 제공자의 정책을 따르며, 원하지 않으면 로컬 통계만 사용할 수 있습니다.", "External AI analysis is optional. Records and your prompt are sent to the selected external service only when you connect it, select a record scope and start analysis. Provider policies govern processing, retention and fees. You can use local statistics without AI.")}</p></details>
      <a class="inline-link" href="${privacy}">${t("개인정보처리방침에서 자세히 보기", "Read the full privacy policy")} <span aria-hidden="true">→</span></a>
    </section>
    <section id="support" class="section support" aria-labelledby="support-title"><div><p class="eyebrow">${t("프로젝트와 지원", "Project and support")}</p><h2 id="support-title">${t("사용 중 궁금한 점이 있나요?", "Need a hand?")}</h2><p>${t("개발·운영: yechankun (Store 게시자: Yeong). 오류 제보와 기능 요청은 GitHub Issues에서 받습니다. 공개 게시판에는 계정 토큰이나 개인정보를 올리지 마세요.", "Developed and maintained by yechankun (Store publisher: Yeong). Report issues or request features through GitHub Issues. Do not post account tokens or personal information publicly.")}</p></div><div class="support-links"><a class="button secondary" href="https://github.com/yechankun/streamer-assist/issues">${t("문의·오류 제보", "Support and bug reports")} <span aria-hidden="true">↗</span></a><a class="inline-link" href="https://github.com/yechankun/streamer-assist">${t("소스 코드 보기", "View the source code")} <span aria-hidden="true">↗</span></a></div></section>
  </main>
  <footer class="site-footer wrap"><div><a class="brand" href="${english ? "index.en.html" : "./"}"><img src="assets/logo.svg" width="28" height="28" alt=""><span>Streamer Assist</span></a><p>${t("치지직·NAVER·YouTube·Google·Twitch와 제휴하지 않은 독립 오픈소스 프로젝트입니다.", "An independent open-source project, not affiliated with CHZZK, NAVER, YouTube, Google or Twitch.")}</p></div><nav aria-label="${t("정책과 프로젝트", "Policies and project")}"><a href="${privacy}">${t("개인정보처리방침", "Privacy policy")}</a><a href="${english ? "terms.en.html" : "terms.html"}">${t("이용약관", "Terms of use")}</a><a href="https://github.com/yechankun/streamer-assist/blob/main/LICENSE">MIT ${t("라이선스", "license")}</a><a href="${english ? "./" : "index.en.html"}" lang="${english ? "ko" : "en"}">${t("English", "한국어")}</a></nav></footer>
</body>
</html>\n`;
}

function generateHomePages(root) {
  const { publicUrl } = siteConfig(root);
  fs.writeFileSync(path.join(root, "docs/index.html"), homePage(false, publicUrl));
  fs.writeFileSync(path.join(root, "docs/index.en.html"), homePage(true, publicUrl));
}
module.exports = { generateHomePages };
