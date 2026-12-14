import type { ReactNode } from "react";
import { Icon } from "./icons";
import "./tool-setup.css";

export function ConnectPlatformButton({ onClick, label = "플랫폼 연결" }: {onClick: () => void; label?: string}) {
  return <button type="button" className="primary setup-connect" onClick={onClick}>
    <Icon name="link" size={17}/>{label}
  </button>;
}

export function ToolSettings({ label, summary, children, className = "" }: {
  label: string; summary: string; children: ReactNode; className?: string;
}) {
  return (
    <details className={"tool-settings " + className}>
      <summary>
        <span>{label}</span>
        <span className="tool-settings-summary">{summary}</span>
        <span className="tool-settings-arrow" aria-hidden="true"><Icon name="arrow" size={15} /></span>
      </summary>
      <div className="tool-settings-body">{children}</div>
    </details>
  );
}
