# Microsoft Store 자동 배포 준비

[English](store-setup.en.md) · **한국어** · [README로 돌아가기](../README.ko.md)

[첫 제출 입력 자료](store-portal.html)에는 가격·속성·제품 선언·연령 등급 확인·패키지·양쪽 언어의 등록 정보·스크린샷·제출 옵션을 한 화면에 모았습니다. URL·설명·runFullTrust 사유·심사 메모에는 복사 버튼이 있습니다. `npm run docs`가 최신 앱 버전과 원본 등록 자료로 이 페이지를 다시 생성하고, main의 문서 배포가 공개합니다. 이 페이지는 입력 자료이며 포털 저장 여부를 증명하지 않습니다.

## 실행되는 자동화

- main push/PR: 70개 이상의 단위 검증과 실제 Electron 검사 → EXE·MSIX 생성 → 내용/개인정보 제외 검증 → 일회용 GitHub 실행기에서 MSIX 설치·실행 검사 → artifact 보관.
- main의 CI 성공 후 package.json 버전이 아직 릴리즈되지 않았는지 확인합니다. 새 버전은 검증된 커밋으로 EXE·MSIX·SHA256 체크섬과 패키지 정보를 GitHub Release에 등록하고 v 태그를 자동 생성합니다. 이미 등록된 버전은 건너뜁니다. 직접 올린 v 태그도 package.json 버전과 일치해야 합니다.
- Store 자동 제출을 켠 경우: 생성한 MSIX를 Microsoft Store CLI로 업데이트 제출. Microsoft 심사 후 공개됩니다.
- 공개 개인정보처리방침은 main 변경에 따라 GitHub Pages에 자동 배포합니다.

**Store Publication Status**는 릴리즈·제출 실행 후와 6시간마다 실제 Store 상태를 읽습니다. CommitStarted는 제출 요청 접수, Certification은 심사 중이며, Published일 때만 공개 완료입니다. CommitFailed·심사/게시 실패는 워크플로를 실패시키고 시크릿을 제거한 오류 보고서를 남깁니다. 늦게 발생한 실패도 이 조회에서 확인합니다.

개발 PC에는 MSIX·테스트 인증서를 설치하지 않습니다. 개발 모드는 계속 npm run dev로 실행하며, 설치 검증은 GitHub-hosted 실행기만 사용합니다.

## 등록한 인증 정보 확인

GitHub Actions → **Store Access Check → Run workflow**로 저장한 시크릿을 검사합니다. 일회용 실행기에서 공식 Store CLI로 인증한 뒤 대상 앱만 읽고 제품 ID·패키지 이름·게시자를 대조합니다. 조회 과정은 제출 생성·수정·게시를 하지 않습니다.

결과는 인증 성공 여부, 앱 식별자 일치와 최초 게시 유무만 담은 `store-access-report` artifact로 제공합니다. 비밀키·토큰·비공개 원본 응답은 출력하지 않습니다. Seller ID는 계정 설정의 숫자 값이며 제품 ID나 CN 문자열이 아닙니다.

`STORE_PUBLISH_ENABLED=true`는 자동 업데이트 작업을 켭니다. 실제 제출 직전에 최초 게시 완료를 검사하므로 아직 첫 게시가 없다면 초안을 수정하지 않고 작업을 실패시킵니다. 인증 성공·업로드·제출 요청 접수를 공개 완료로 표시하지 않습니다.

## 첫 제출 초안 관리

첫 게시 이후 릴리즈의 Store 작업은 `prepare-store-submission.ps1 -UpdatePublished -Commit`으로 검증된 MSIX와 한·영 등록 정보·스크린샷·심사 안내를 함께 제출합니다. 기존 편집 가능한 초안을 유지하고, 초안이 없으면 업데이트 초안을 생성합니다. 가격·공개 설정·등급·선언은 보존하며 심사 중인 제출을 교체하지 않습니다. 이전 앱 작성 심사 안내는 최신 안내로 교체하되 뒤에 추가한 게시자 메모는 유지합니다.

### 포털 최초 제출 이후의 자동 업데이트

Properties의 개인정보·지원 URL과 Submission options의 제한 권한 설명처럼 API에서 지원하지 않는 입력은 최초 제출 때 포털에 저장해야 합니다. 해당 제출은 포털에서 심사 요청까지 완료합니다. 최초 제출에 포털을 사용한 사실은 이후 자동 업데이트를 금지하는 조건이 아닙니다. 첫 게시 후 API가 마지막 게시본을 복사해 새 업데이트 초안을 만들면 기존 제출 설정을 이어받습니다. 진행 중인 API 초안은 조회만 하고, API에서 지원하지 않는 내용을 바꿔야 한다면 해당 제출은 포털에서 완료합니다. [Microsoft의 API·포털 혼용 제약과 게시본 복사 설명](https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions)을 참고하세요.

**Store Submission → inspect**는 변경 없이 실제 게시본과 진행 중인 초안을 각각 조회합니다. 보고서의 `livePublished`는 현재 게시본이 확인됐는지, `status`·`published`는 조회 대상으로 선택한 제출의 상태를 뜻합니다. `updateState`에는 업데이트 가능 경로, 게시본과 다른 필드 이름, 업로드 URL 존재 여부가 표시됩니다. URL 존재 여부만으로 초안 생성 경로를 단정하지 않습니다.

| 상태 | 처리 |
| --- | --- |
| 초안 없음 | 마지막 게시본에서 API 초안 생성 |
| 편집 가능한 초안 | 기존 초안 수정·업로드·제출 |
| 해당 패키지가 이미 게시됨·심사 중임 | 중복 제출 없이 상태 보고 |
| 다른 제출이 심사·게시 중임 | 현재 제출 유지, 완료 후 재개 |
| 409와 내부 상태 `None` | 아래 복구 절차 또는 포털에서 완료 |

릴리즈 작업과 **update-prepare / update-submit**은 `-RecoverUnchangedDraft`를 사용합니다. 정확한 409/None 응답이 발생하고 초안의 전체 내용이 확인된 게시본과 같을 때에만, 공개 설정 백업과 최신 상태·참조·내용 재확인 후 해당 복사 초안의 삭제·재생성을 한 번 시도합니다. 설명·패키지·가격·메모 등 별도 수정사항이 있거나 검사 중 내용이 바뀌면 삭제하지 않습니다. 백업에는 인증 정보·업로드 URL·비공개 응답·연령 설문이 없습니다.

Microsoft가 API 삭제도 거부하면 보고서에 `PortalActionRequired`와 다음 조치를 남깁니다. 별도 변경사항을 확인한 후 포털에서 기존 초안을 완료하거나 진행 중인 업데이트 초안만 정리합니다. 새 포털 초안을 만들지 말고 **update-submit**을 실행하세요. `package_run_id`에는 현재 제출할 버전의 검증된 **Windows Release** 실행 ID를 직접 입력합니다. 구버전 실행 ID를 기본값으로 사용하지 않습니다. 이 경로는 최초 제출용 `create-submit`·`resume-submit`과 다릅니다. 게시된 제품은 삭제 대상이 아닙니다.

패키지를 반영하는 두 스크립트는 인증 요청 전에 실제 MSIX의 식별자·버전·x64 선언·Google 설정과 내장 ASAR의 앱 버전을 검사합니다. 제출 자료와 패키지 내용이 일치하고, 체크아웃한 `package.json`의 버전과도 같아야 합니다. 이전 버전의 검증된 artifact도 현재 버전 제출에 재사용할 수 없습니다.

일반 업데이트도 PUT 직전에 초안 내용·편집 가능 상태·제출 참조를 다시 조회합니다. 준비 중 공개 방식이나 메모 등이 변경된 것을 확인하면 요청을 보내지 않으므로 최신 초안에서 다시 준비합니다. 스크린샷 이름에는 PNG의 SHA-256을 넣고 현재 언어별 설명을 반영합니다. 같은 버전의 이미지를 교체할 수 있으며, 같은 이미지의 설명만 바꾸면 기존 이미지 ID를 유지합니다. 대체한 이전 x64 업로드 대기 항목은 요청에서 빼고, 요청에 남는 모든 업로드 대기 파일이 ZIP에 있는지 검사합니다. 파일을 확보하지 못한 다른 패키지·이미지는 제출 준비를 중단합니다.

**Store Submission** 수동 워크플로의 inspect는 현재 초안을 읽고, prepare는 설명·이미지·검증된 MSIX를 반영하며, submit은 그 초안을 제출합니다. create는 기존 초안을 삭제하지 않고 API 초안 생성을 요청합니다.

recreate-submit은 삭제를 승인한 빈 최초 초안에만 사용합니다. 게시된 버전이 없고 설명·패키지·심사 메모·트레일러가 없는 PendingCommit 초안인지 다시 확인합니다. 공개 가능한 카테고리·무료 가격·공개 방식·기능 선언만 별도 artifact에 먼저 보관한 뒤 해당 초안만 삭제하고, 새 API 초안에 등록 자료를 반영해 제출합니다. 가격·공개 설정·선언은 기존 응답의 값을 유지합니다.

Partner Center에서 만든 초안은 Microsoft가 API 삭제를 거부할 수 있습니다. 이 경우 포털에서 진행 중인 제출 초안만 삭제한 다음 create-submit을 실행합니다. 앱 등록은 유지하며 포털에서 새 초안을 만들지 않습니다. settings_backup_run_id에는 기존 공개 설정 백업이 있는 Store Submission 실행 ID를 지정합니다. 새 초안은 API로 생성하고 수정·제출도 API로 이어갑니다.

심사 요청 없이 제출 준비까지만 하려면 **create-prepare**를 사용합니다. 이 역시 포털 초안을 삭제한 후 실행하며, 새 초안은 자동화에서 생성합니다. 포털에서 직접 다시 만들면 API의 수정·삭제 요청이 거부될 수 있습니다. 제출용 심사 메모는 [store-review-notes.txt](store-review-notes.txt)의 2,583자 요약을 사용하고 전체 검토 문서를 링크합니다. 제한은 4,000자이며 사용자 메모를 합칠 때도 검증합니다.

API 초안 생성 후 업로드·제출 단계에서 실행이 중단되면 resume-submit으로 이어갑니다. 기존 공개 설정을 복구하고 현재 초안에 자료를 올려 제출하며, 새 초안을 만들거나 삭제하지 않습니다.

retry-name-failure는 예약 이름 오류 하나로 CommitFailed가 된 최초 API 초안에만 사용합니다. 현재 설명·이미지·패키지·심사 메모가 준비된 자료와 일치하는지 다시 검사한 뒤, 같은 자료로 초안을 재생성해 수정된 패키지를 제출합니다. 다른 오류나 추가 등록 내용이 있으면 삭제를 차단합니다.

백업 보관 기간은 90일이며 비밀키·업로드 URL·계정 정보·비공개 원본 응답·연령 설문을 포함하지 않습니다. API에 없는 연령 설문 답변을 생성하거나 수정하지 않습니다.

## 최초 제출용 패키지 생성

GitHub Actions → Windows Release → Run workflow를 실행하면 등록한 Store 식별자와 승인된 배포용 Google 앱 설정을 넣은 MSIX를 만듭니다. 이 수동 실행은 artifact만 생성하며 GitHub Release나 Store 제출을 수행하지 않습니다. 최초 Store 제출에는 이 artifact를 사용합니다. 이후 v 태그에서는 릴리즈·Store 업데이트 흐름이 자동 실행됩니다.

## 최초 등록 (개발자 1회)

속성·제출 옵션에 사용할 값은 [store-portal-fields.json](store-portal-fields.json)에 있습니다. 속성에서 개인정보처리방침·지원 연락처·웹사이트를 저장하고, 제품 선언에 생성형 AI 기능을 표시합니다. 제출 옵션에서 runFullTrust 설명을 입력하고 저장합니다. 이 권한은 Electron 데스크톱 실행에 필요합니다. 생성형 AI는 사용자가 연결한 AI의 선택적 채팅 분석 기능을 말합니다. 오래된 API의 privacyPolicy/supportContact/websiteUrl 필드는 무시되므로 자동화가 이 값을 저장했다고 표시하지 않습니다.

속성의 기본 카테고리는 **유틸리티 및 도구**, 보조 카테고리는 비워둡니다. **개인정보에 접근·수집·전송하는 앱**은 채팅·닉네임·계정 정보를 처리하므로 **예**로 지정합니다. 생성형 AI 선언은 선택하고, 접근성 준수 검증·펜/잉크·게임 녹화 선언과 몰입형/VR 표시 모드는 선택하지 않습니다. 접근성 선언은 화면 읽기 도구 등을 통한 별도 검증 완료 후에 지정합니다. 추가 하드웨어 요구 사항은 선택 항목이며 실제 검증하지 않은 RAM·GPU 최소값을 입력하지 않습니다. runFullTrust 사유는 준비 파일의 영문 **422자(공백 포함)**를 사용합니다.

수동 Windows Release 실행의 `publish_release`를 켜면 해당 새 버전을 공개합니다. Store 제출의 `package_run_id`에는 수동 빌드 또는 CI 후 자동 릴리즈의 실행 ID를 지정할 수 있습니다. `release` 패키지 검증 작업이 성공해야 하며, 별도 Store 작업 실패만으로 검증된 MSIX를 폐기하지 않습니다.

이미 GitHub에 공개한 같은 버전의 Store 제출만 다시 시도하려면 **Windows Release → Run workflow → retry_store**를 켭니다. 해당 버전의 기존 공개 릴리즈에서 원래 MSIX와 `store-package.json`을 내려받아 검사하고 Store 작업을 실행합니다. 새 패키지를 빌드하거나 GitHub 릴리즈 파일을 바꾸지 않습니다. 공개 릴리즈 또는 원본 파일이 없으면 중단하며, `STORE_PUBLISH_ENABLED=true` 설정이 필요합니다. 앱 코드를 변경해 배포하려면 새 버전을 지정합니다.

설명·스크린샷·MSIX 업로드가 끝나도 첫 제출의 모든 필수 항목이 완료되었다는 뜻은 아닙니다. Partner Center에서 가격 및 사용 가능 여부, 속성·제품 선언, 연령 등급, 패키지, Store 등록 정보를 확인합니다. API가 상세 오류를 제공하지 않는 InvalidState는 포털의 유효성 검사 오류를 확인해야 합니다. 연령 등급 답변이나 제품 선언을 임의로 생성하지 않으며, 첫 API 초안을 포털에서 수정하면 API 수정·제출이 막힐 수 있으므로 오류 내용을 확인한 후 진행합니다. [공식 제출 안내](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/create-app-submission), [API 관리 제약](https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions).

속성·제한 권한 등 API가 지원하지 않는 항목을 현재 초안의 포털에서 저장해야 한다면, 이후 그 초안의 나머지 입력과 심사 제출도 **포털에서 완료**합니다. 아직 PendingUpload로 표시되는 패키지·이미지는 입력 자료 페이지의 릴리즈 MSIX·스크린샷을 사용해 업로드하고 포털 검증 결과를 확인합니다. 포털 저장 후 API submit을 다시 실행하거나 초안을 반복 삭제하지 않습니다. 첫 게시가 Published로 확인된 다음부터 새 버전의 자동 API 업데이트를 사용합니다.

Microsoft Store 새 개발자 등록 경로 https://storedeveloper.microsoft.com 에서 계정을 만들고 앱 이름을 예약합니다. MSIX용 앱을 선택하고 최초 제출의 설명·연령 등급·스크린샷·개인정보처리방침과 심사 메모를 작성합니다. 첫 게시 이후 API 자동 업데이트를 사용합니다. CI가 계정 등록·신원 확인·앱 이름 예약을 대신 수행하지는 않습니다.

개인정보 URL: https://yechankun.github.io/streamer-assist/privacy.html

심사 메모는 [certification.md](certification.md)를 바탕으로 작성합니다. 실제 플랫폼 로그인 확인용 테스트 환경이 필요하면 Partner Center의 비공개 심사 메모에 제공하며 공개 저장소에 개인 로그인 정보를 넣지 않습니다.

## GitHub Actions Variables (공개 식별자)

| 이름                        | 값                                                                         |
| --------------------------- | -------------------------------------------------------------------------- |
| MSIX_DISPLAY_NAME           | Partner Center에서 예약한 앱 이름 (패키지 표시 이름, 게시자 이름과 별개)   |
| MSIX_IDENTITY_NAME          | Partner Center → 제품 관리 → 제품 ID에 표시된 Package/Identity/Name        |
| MSIX_PUBLISHER              | 같은 화면의 Package/Identity/Publisher 문자열 전체 (CN=…)                  |
| MSIX_PUBLISHER_DISPLAY_NAME | Store에 등록한 게시자 표시 이름                                            |
| MSSTORE_PRODUCT_ID          | 예약한 앱의 Store 제품 ID (9… 형태)                                        |
| GOOGLE_DESKTOP_CLIENT_ID    | 기존 Google Desktop OAuth Client ID. 생략하면 저장소의 공개 Client ID 사용 |
| STORE_PUBLISH_ENABLED       | 자동 업데이트를 켜려면 true. 실제 제출에는 첫 게시 완료가 필요합니다.       |

일부 MSIX 식별자만 입력하면 빌드를 실패시킵니다. 아무 식별자도 없으면 StreamerAssist.Development 이름으로 검증용 MSIX만 생성합니다. 개발용 식별자는 Store에 제출할 수 없습니다.

## GitHub Actions Secrets (CI 인증)

| 이름                         | 용도                                           |
| ---------------------------- | ---------------------------------------------- |
| MSSTORE_TENANT_ID            | Partner Center에 연결한 Microsoft Entra 테넌트 |
| MSSTORE_CLIENT_ID            | 제출용 Entra 애플리케이션 ID                   |
| MSSTORE_CLIENT_SECRET        | 해당 애플리케이션의 비밀키                     |
| MSSTORE_SELLER_ID            | Partner Center Seller/Publisher 식별자         |
| GOOGLE_DESKTOP_CLIENT_SECRET | 설치형 Google OAuth 앱 설정                    |

Microsoft Store 제출 애플리케이션은 대상 Partner Center 계정의 Manager 역할과 API 접근 권한이 필요합니다. 인증 정보는 GitHub Secrets에 등록하고 채팅·코드·스크린샷에 넣지 않습니다. msstore CLI의 인증 정보 출력 명령은 CI에서 실행하지 않습니다.

Google Desktop의 client secret은 설치형 공개 클라이언트 설정이므로 배포된 프로그램에서 숨길 수 없습니다. 빌드는 앱용 Client ID/Secret만 별도 리소스에 포함합니다. 개인 계정의 access/refresh token·개발 프로필·.env.local은 포함하지 않습니다. Google OAuth 공개 동의 화면과 필요한 검증도 준비해야 합니다.

## 버전과 로컬 빌드

npm run dist:msix로 MSIX만, npm run dist:all로 EXE와 MSIX를 만듭니다. npm run verify:msix는 manifest·코드·리소스·개인 데이터 제외를 검사합니다. MSIX의 첫 버전 필드는 0일 수 없고 마지막 필드는 Store용 0이므로 앱 버전의 major에 1을 더해 매핑합니다. 앱 0.1.0 → MSIX 1.1.0.0, 앱 1.0.0 → MSIX 2.0.0.0입니다. CI 빌드 번호를 마지막 필드에 넣지 않습니다.

로컬 Store 식별자는 store.config.example.json을 .store.local.json으로 복사해 입력할 수 있습니다. 이 파일은 Git에서 제외합니다. 로컬 빌드는 .env.local의 시크릿을 자동으로 배포 파일에 복사하지 않습니다. 배포용 앱 설정을 넣으려면 GOOGLE_DESKTOP_CLIENT_ID/GOOGLE_DESKTOP_CLIENT_SECRET 환경 변수를 지정합니다.

unsigned MSIX는 Store 업로드용이며 직접 설치하려면 신뢰할 수 있는 서명이 필요합니다. CI의 임시 테스트 서명은 게시되지 않습니다. Store 서명은 GitHub의 EXE 경고를 제거하지 않습니다.

## 제출 전 Windows 인증 검사

CI는 패키지 검사와 실제 MSIX 설치·실행을 수행합니다. Microsoft의 Windows App Certification Kit(WACK) 검사와 실제 YouTube·치지직 로그인/방송 수신 검증은 정식 제출 전에 별도 Windows 테스트 환경에서 수행합니다. WACK와 Microsoft 심사를 통과했다고 표시하지 않습니다. 불합격 보고서가 오면 해당 사유를 보완해 새 버전으로 제출합니다.

공식 자료: [Store CI/CD](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/github-actions), [MSIX 버전 요구](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/package-version-numbering?pivots=store-installer-msix), [심사 절차](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-certification-process).
