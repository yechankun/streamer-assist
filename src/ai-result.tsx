import { memo, useLayoutEffect, useRef, type ReactNode } from "react";
import { Lexer, type MarkedToken, type Token, type Tokens } from "marked";
import type { AiResultAnchor } from "./ai-types";

// Provider text can contain viewer input. Build only the elements we support.
// HTML stays literal and viewing a result never navigates or fetches media.
function renderTokens(tokens: Token[]): ReactNode {
  return tokens.map((token, key) => {
    const t = token as MarkedToken;
    switch (t.type) {
      case "space": case "def": return null;
      case "hr": return <hr key={key} />;
      case "heading": {
        const Heading = (["h1","h2","h3","h4","h5","h6"] as const)[t.depth - 1];
        return <Heading key={key}>{renderTokens(t.tokens)}</Heading>;
      }
      case "paragraph": return <p key={key}>{renderTokens(t.tokens)}</p>;
      case "blockquote": return <blockquote key={key}>{renderTokens(t.tokens)}</blockquote>;
      case "list": {
        const items = t.items.map((item, i) => <li key={i}>{renderTokens(item.tokens)}</li>);
        return t.ordered ? <ol key={key} start={t.start || 1}>{items}</ol> : <ul key={key}>{items}</ul>;
      }
      case "checkbox": return t.checked ? "☑ " : "☐ ";
      case "table": {
        const cells = (row: Tokens.TableCell[]) => row.map((cell, i) => {
          const Cell = cell.header ? "th" : "td";
          return <Cell key={i} scope={cell.header ? "col" : undefined} style={{textAlign:cell.align || undefined}}>
            {renderTokens(cell.tokens)}
          </Cell>;
        });
        return <div key={key} className="ai-table-scroll">
          <table>
            <thead><tr>{cells(t.header)}</tr></thead>
            <tbody>{t.rows.map((row, i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
          </table>
        </div>;
      }
      case "strong": return <strong key={key}>{renderTokens(t.tokens)}</strong>;
      case "em": return <em key={key}>{renderTokens(t.tokens)}</em>;
      case "del": return <del key={key}>{renderTokens(t.tokens)}</del>;
      case "code": return <pre key={key}><code>{t.text}</code></pre>;
      case "codespan": return <code key={key}>{t.text}</code>;
      case "br": return <br key={key} />;
      case "link": return <span key={key} title={t.href}>{renderTokens(t.tokens)}</span>;
      case "image": return t.text;
      case "text": return t.tokens ? renderTokens(t.tokens) : t.text;
      case "escape": return t.text;
      default: return t.raw;
    }
  });
}

export const AiResultBody = memo(function AiResultBody({text}: {text: string}) {
  try {
    const tokens = Lexer.lex(text, {gfm:true});
    // Leave unformatted transcripts intact, including tabs and hard breaks.
    const plain = tokens.every(t => t.type === "space" || t.type === "html" ||
      (t.type === "paragraph" && t.tokens?.every((part: Token) =>
        part.type === "text" || part.type === "br" || part.type === "html" || (part.type === "link" && part.autolink))));
    if (!plain) return <article className="ai-markdown">{renderTokens(tokens)}</article>;
  } catch {
    // Even a malformed or excessively nested answer must stay readable.
  }
  return <pre className="ai-plain">{text}</pre>;
});

// Track a character on the first visible line. Pixels alone would point to
// another passage after changing the font scale or moving to a smaller window.
function readingPosition(reader: HTMLElement, id: string): AiResultAnchor | undefined {
  if (!reader.scrollTop) return {id, offset:0};
  const box = reader.getBoundingClientRect();
  const point = document.caretPositionFromPoint(box.left + 12, box.top + 10);
  if (!point || !reader.contains(point.offsetNode)) return;
  const range = document.createRange();
  range.selectNodeContents(reader);
  range.setEnd(point.offsetNode, point.offset);
  const offset = range.toString().length;
  range.collapse(false);
  return {id, offset, inset:range.getBoundingClientRect().top - box.top};
}

function restorePosition(reader: HTMLElement, mark: AiResultAnchor) {
  if (!mark.offset && mark.inset == null) { reader.scrollTop = 0; return; }
  const walker = document.createTreeWalker(reader, NodeFilter.SHOW_TEXT);
  let remaining = mark.offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = (node as Text).length;
    if (remaining >= size) { remaining -= size; continue; }
    const range = document.createRange();
    range.setStart(node, remaining);
    range.collapse(true);
    reader.scrollTop += range.getBoundingClientRect().top - reader.getBoundingClientRect().top - (mark.inset ?? 0);
    return;
  }
}

export function AiResultReader({id, text, active, anchor, onAnchorChange, children}: {
  id: string; text: string; active: boolean; anchor: AiResultAnchor;
  onAnchorChange: (anchor: AiResultAnchor) => void; children: ReactNode;
}) {
  const reader = useRef<HTMLDivElement>(null);
  const position = useRef<AiResultAnchor>(anchor.id === id ? anchor : {id, offset:0});
  const ready = active && !!text;
  useLayoutEffect(() => {
    const element = reader.current;
    if (!ready || !element) return;
    let restoredTop = 0;
    const restore = () => {
      if (!element.clientHeight) return;
      restorePosition(element, position.current);
      restoredTop = element.scrollTop;
    };
    const remember = () => {
      if (!element.clientHeight || element.scrollTop === restoredTop) return;
      const next = readingPosition(element, id);
      if (next) { position.current = next; restoredTop = element.scrollTop; onAnchorChange(next); }
    };
    restore();
    // Store the final position, not an IPC draft on every wheel tick.
    element.addEventListener("scrollend", remember);
    const observer = new ResizeObserver(() => {
      // Incoming chunks can change the height while the wheel is still
      // moving. Don't pull the reader back to the last settled position.
      if (element.scrollTop === restoredTop) restore();
    });
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
      element.removeEventListener("scrollend", remember);
      remember();
    };
  }, [id, ready, onAnchorChange]);

  return <div ref={reader} className="ai-result-reader" role="region" tabIndex={0}
    aria-label="AI 분석 결과 본문" aria-live="off" onCopy={event => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount !== 1) return;
      const range = selection.getRangeAt(0);
      if (!event.currentTarget.contains(range.startContainer) || !event.currentTarget.contains(range.endContainer)) return;
      event.clipboardData.setData("text/plain", event.currentTarget.firstElementChild?.matches(".ai-plain")
        ? range.toString() : selection.toString());
      event.preventDefault();
    }}>
    {text ? <AiResultBody text={text}/> : children}
  </div>;
}
