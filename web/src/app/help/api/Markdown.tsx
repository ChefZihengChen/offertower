import type { ReactNode } from "react";
import { link } from "@/components/ui";
import { CopyCode } from "./CopyCode";

// A small reader for the API billing notice (docs/api-billing*.md): headings, paragraphs, lists, bold, inline code,
// links and code blocks; nothing else is needed and no package is added. The "[English](…)" line is dropped: the page
// has its own language switch. Links that leave the app open in a new tab and carry ↗.

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] !== undefined) out.push(<strong key={k} className="font-semibold text-slate-900">{inline(m[1], k)}</strong>);
    else if (m[2] !== undefined) out.push(<code key={k} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em] text-slate-800">{m[2]}</code>);
    else {
      const href = m[4], external = /^https?:\/\//.test(href);
      out.push(external
        ? <a key={k} href={href} target="_blank" rel="noopener noreferrer" className={link}>{m[3]} ↗</a>
        : <span key={k}>{m[3]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, copyLabel, copiedLabel, copy = true }: { text: string; copyLabel: string; copiedLabel: string; copy?: boolean }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0, n = 0;
  while (i < lines.length) {
    const l = lines[i];
    const key = `b${n++}`;
    if (!l.trim() || /^\[(English|中文)\]\([^)]*\)\s*$/.test(l.trim())) { i++; continue; }
    if (l.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      blocks.push(<CopyCode key={key} code={code.join("\n")} copyLabel={copyLabel} copiedLabel={copiedLabel} copy={copy} />);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) {
      const lvl = h[1].length;
      blocks.push(lvl === 1 ? null : lvl === 2
        ? <h2 key={key} className="mt-8 text-base font-semibold text-slate-900">{inline(h[2], key)}</h2>
        : <h3 key={key} className="mt-5 text-sm font-semibold text-slate-900">{inline(h[2], key)}</h3>);
      i++; continue;
    }
    if (/^\s*(-|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*(-|\d+\.)\s+/.test(lines[i])) {
        let it = lines[i].replace(/^\s*(-|\d+\.)\s+/, "");
        // a list item may go on in the next lines when they are indented
        for (i++; i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*(-|\d+\.)\s+/.test(lines[i]); i++) it += ` ${lines[i].trim()}`;
        items.push(it);
      }
      const cls = `mt-2 space-y-1 pl-5 text-sm leading-6 text-slate-700 ${ordered ? "list-decimal" : "list-disc"}`;
      const li = items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>);
      blocks.push(ordered ? <ol key={key} className={cls}>{li}</ol> : <ul key={key} className={cls}>{li}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith("```") && !/^#{1,3}\s/.test(lines[i]) && !/^\s*(-|\d+\.)\s+/.test(lines[i])) para.push(lines[i++].trim());
    blocks.push(<p key={key} className="mt-3 max-w-2xl text-sm leading-6 text-slate-700">{inline(para.join(" "), key)}</p>);
  }
  return <div data-markdown>{blocks}</div>;
}

/** The first "# " line: the page's title. */
export const titleOf = (text: string) => /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
