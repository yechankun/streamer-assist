import { Icon } from "./icons";
import { byteSize } from "./ai-common";
import { AiProviderIcon } from "./ai-provider-icon";
import type { AiProvider } from "./ai-types";

function moduleError(detail: string) {
  if (/escaped|unsafe|symbolic link|reparse point|not a plain|managed directory/i.test(detail))
    return "연결 모듈의 저장 위치를 확인하지 못했습니다.";
  if (/ENOSPC/.test(detail)) return "디스크에 설치 공간이 부족합니다.";
  if (/EACCES|EPERM|EBUSY/.test(detail)) return "설치 폴더에 쓸 수 없습니다. 폴더 권한과 사용 중인 파일을 확인하세요.";
  if (/rate.limit|HTTP 429/i.test(detail)) return "GitHub 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.";
  if (/HTTP|fetch|download|timeout|network|ECONN|ENOTFOUND/i.test(detail))
    return "모듈을 내려받지 못했습니다. 인터넷 연결을 확인하세요.";
  if (/verification|signature|integrity|hash|digest|sha256/i.test(detail))
    return "설치 파일을 검증하지 못해 설치를 중단했습니다.";
  if (/in use/i.test(detail)) return "AI 작업이 끝난 뒤 다시 시도하세요.";
  if (/[가-힣]/.test(detail) && !/(?:https?:|[a-z]:[\\/])/i.test(detail)) return detail;
  return "연결 모듈을 준비하지 못했습니다. 다시 시도하세요.";
}

export function AiComponentPanel({ provider, pending, error, onAction, onConfigure }: {
  provider: AiProvider; pending: boolean; error?: string;
  onAction: (action: string) => void; onConfigure: () => void;
}) {
  const component = provider.component;
  const installed = !!component?.version;
  const downloading = ["checking", "installing", "downloading", "updating", "removing", "rolling-back"].includes(component?.status || "");
  const checking = component?.updateCheckStatus === "checking";
  const busy = pending || downloading || checking;
  const updateAvailable = component?.updateCheckStatus === "checked" && component.updateAvailable && !!component.latestVersion;
  const bytes = component?.totalInstalledBytes || component?.bytes;
  const failedCheck = component?.updateCheckStatus === "failed";
  const failure = !busy && (error || component?.error || component?.updateCheckError);
  const current = installed && component?.updateCheckStatus === "checked" && !!component.latestVersion && !updateAvailable;
  const actionLabel = downloading ? "준비 중…" : !installed ? (error || component?.error ? "다시 시도" : "설치하기")
    : current ? "최신 버전" : "업데이트";

  return <section className="ai-component-panel" aria-label="AI 연결 모듈 관리" aria-busy={busy}>
    <div className="ai-component-intro">
      <AiProviderIcon providerId={provider.id} size={24} />
      <h2>{provider.name} 연결 모듈</h2>
    </div>
    {(installed || (!failedCheck && component?.latestVersion)) && <div className="ai-component-versions">
      {installed && <div><span>설치된 버전</span><strong>v{component?.version}</strong></div>}
      {component?.latestVersion && component.latestVersion !== component.version && !failedCheck && <div><span>최신 버전</span><strong>v{component.latestVersion}</strong></div>}
      {!!bytes && <div><span>보관 용량</span><strong>{byteSize(bytes)}</strong></div>}
    </div>}
    {downloading && <progress aria-label="연결 모듈 설치 진행률" max="1" value={component?.progress || undefined} />}
    {failure && <p className="ai-component-message" role="status">
      <Icon name="info" size={16} />{moduleError(failure)}
    </p>}
    <div className="ai-component-buttons">
      <button className={current && !downloading ? "primary ai-component-current" : "primary"} aria-label={installed ? "AI 연결 모듈 업데이트" : undefined}
        disabled={busy || (installed && !updateAvailable)}
        onClick={() => onAction(installed ? "ai-adapter-update" : "ai-adapter-install")}>
        {current && !downloading && <Icon name="check" size={15} />}{actionLabel}
      </button>
      <button className="secondary" disabled={busy} onClick={() => onAction("ai-adapter-check")}>
        <Icon name="refresh" size={14} />{checking ? "버전 확인 중…" : "버전 확인"}
      </button>
      {installed && <button className="secondary" disabled={pending || downloading} onClick={onConfigure}>연결 설정</button>}
    </div>
    <div className="ai-component-secondary">
      <details className="ai-component-distribution">
        <summary>배포 정보 <Icon name="chevronDown" size={14} /></summary>
        <div className="ai-component-source">GitHub · {component?.repository || "yechankun/streamer-assist-ai-connectors"}</div>
      </details>
      {component?.previousVersion && <button className="text-button" disabled={busy} onClick={() => onAction("ai-adapter-rollback")}>이전 버전 v{component.previousVersion} 복원</button>}
      {installed && <button className="text-button" disabled={busy} onClick={() => onAction("ai-adapter-remove")}>연결 모듈 제거</button>}
    </div>
  </section>;
}
