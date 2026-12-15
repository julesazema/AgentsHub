// The Markdown agents write, rendered as React elements (never as HTML): code
// blocks, headings, lists, quotes, tables (as monospace), inline code, bold,
// italics and links.

import type { ReactNode } from "react";
import { parseBlocks } from "../markdown";

/** Inline code, bold, italics and links. */
export function inline(text: string, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let n = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}${n++}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[1]}</code>);
    else if (m[2] !== undefined || m[3] !== undefined) out.push(<strong key={k}>{inline(m[2] ?? m[3], k)}</strong>);
    else if (m[4] !== undefined) out.push(<em key={k}>{inline(m[4], k)}</em>);
    else if (/^https?:\/\//.test(m[6]))
      out.push(
        <a key={k} href={m[6]} target="_blank" rel="noreferrer noopener">
          {m[5]}
        </a>,
      );
    else out.push(m[5]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {parseBlocks(text).map((b, i) => {
        switch (b.kind) {
          case "code":
            return (
              <pre key={i} className="md-code">
                {b.text}
              </pre>
            );
          case "table":
            return (
              <pre key={i} className="md-code md-table">
                {b.text}
              </pre>
            );
          case "heading":
            return (
              <p key={i} className={`md-h md-h${Math.min(b.level, 3)}`}>
                {inline(b.text)}
              </p>
            );
          case "rule":
            return <hr key={i} />;
          case "quote":
            return (
              <blockquote key={i} className="md-quote">
                {inline(b.text)}
              </blockquote>
            );
          case "list": {
            const items = b.items.map((it, j) => <li key={j}>{inline(it, `${j}-`)}</li>);
            return b.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
          }
          default:
            return <p key={i}>{inline(b.text)}</p>;
        }
      })}
    </div>
  );
}
