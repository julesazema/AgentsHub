// The block structure of the Markdown agents write (see components/Markdown.tsx).

export type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "table"; text: string }
  | { kind: "rule" }
  | { kind: "para"; text: string };

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const close = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++]);
      i++; // the closing fence (or the end)
      blocks.push({ kind: "code", lang: fence[2], text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++].trim());
      blocks.push({ kind: "table", text: rows.filter((r) => !/^\|[\s:|-]+\|$/.test(r)).join("\n") });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", text: quoted.join("\n") });
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m && /\d/.test(m[2]) === ordered && m[1].length <= 1) {
          items.push(m[3]);
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length > 0) {
          // A continuation (or a nested item, kept as text).
          items[items.length - 1] += "\n" + lines[i].trim();
        } else {
          break;
        }
        i++;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|~~~|#{1,6}\s|>|\|)/.test(lines[i]) &&
      !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    if (para.length === 0) para.push(lines[i++]);
    blocks.push({ kind: "para", text: para.join("\n") });
  }
  return blocks;
}

const FILE_EXTENSIONS =
  "ts|tsx|js|jsx|mjs|cjs|json|jsonl|rs|toml|md|mdx|css|scss|html|py|go|java|kt|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|bash|zsh|fish|yml|yaml|lock|txt|sql|vue|svelte|xml|svg|png|jpe?g|gif|webp|ini|cfg|conf|env|gradle|proto|graphql|dart|lua|zig|ex|exs|nix";
const NAMED_FILE = new RegExp(`^[\\w@-][\\w@.-]*\\.(?:${FILE_EXTENSIONS})$`, "i");

/**
 * Whether `text` (inline code, a link) names a file: a path with a folder
 * (`src/app.ts`, `./run`, `~/notes/a`), or a name with a known extension
 * (`Cargo.toml`), maybe followed by `:line`. Not `useApp.getState`, `v0.1.5`,
 * a folder (`src/`) or a URL.
 */
export function looksLikeFile(text: string): boolean {
  const path = text.replace(/:\d+(?::\d+)?$/, "");
  if (!path || path.length > 200 || /^[a-z][a-z0-9+.-]*:/i.test(path)) return false;
  if (path.includes("/")) return /^[~\w@.\/-]+$/.test(path) && !path.endsWith("/") && /[\w@-]$/.test(path);
  return NAMED_FILE.test(path);
}
