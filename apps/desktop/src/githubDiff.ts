// A pull request's changes, as GitHub sends them (a patch per file), made ready to show.

import type { GhFile, GhReviewThread } from "./protocol";

export interface DiffRow {
  /** `note`: git's own word on the line above ("No newline at end of file"). */
  kind: "same" | "add" | "del" | "note";
  /** Its line in the file before, and after. */
  old: number | null;
  new: number | null;
  text: string;
  /** The part that changed, when the line answers another one: from, to. */
  mark?: [number, number];
}

export interface Hunk {
  /** The first line shown, in the file after (before, when nothing of it is left). */
  line: number;
  /** What git says it is in: a function, a heading. */
  context: string;
  rows: DiffRow[];
}

export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let before = 0;
  let after = 0;
  for (const line of patch.split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (head) {
      before = Number(head[1]);
      after = Number(head[2]);
      hunks.push({ line: head[3] === "0" ? before : after, context: head[4], rows: [] });
      continue;
    }
    const rows = hunks[hunks.length - 1]?.rows;
    if (!rows) continue;
    const text = line.slice(1);
    if (line[0] === "+") rows.push({ kind: "add", old: null, new: after++, text });
    else if (line[0] === "-") rows.push({ kind: "del", old: before++, new: null, text });
    else if (line[0] === "\\") rows.push({ kind: "note", old: null, new: null, text: text.trim() });
    else if (line[0] === " ") rows.push({ kind: "same", old: before++, new: after++, text });
  }
  for (const h of hunks) markChanges(h.rows);
  return hunks;
}

/** Lines removed then as many added answer each other, one by one: marks what differs in each. */
function markChanges(rows: DiffRow[]) {
  const run = (from: number, kind: DiffRow["kind"]) => {
    let end = from;
    while (rows[end]?.kind === kind) end++;
    return end;
  };
  for (let i = 0; i < rows.length; ) {
    const added = run(i, "del");
    if (added === i) {
      i++;
      continue;
    }
    const end = run(added, "add");
    const n = added - i;
    if (end - added === n) for (let k = 0; k < n; k++) markPair(rows[i + k], rows[added + k]);
    i = end;
  }
}

function markPair(a: DiffRow, b: DiffRow) {
  const shorter = Math.min(a.text.length, b.text.length);
  let start = 0;
  while (start < shorter && a.text[start] === b.text[start]) start++;
  let tail = 0;
  while (tail < shorter - start && a.text[a.text.length - 1 - tail] === b.text[b.text.length - 1 - tail]) tail++;
  // Whole words: 500 to 20, not 50 to 2.
  const word = (line: string, at: number) => /\w/.test(line[at - 1] ?? "") && /\w/.test(line[at] ?? "");
  while (start > 0 && (word(a.text, start) || word(b.text, start))) start--;
  while (tail > 0 && (word(a.text, a.text.length - tail) || word(b.text, b.text.length - tail))) tail--;
  // Lines with little in common (their indentation aside) were rewritten: the whole line says it.
  const indent = /^\s*/.exec(a.text)![0].length;
  const common = Math.max(0, start - indent) + tail;
  if (common * 2 < Math.max(a.text.length, b.text.length) - indent) return;
  if (start < a.text.length - tail) a.mark = [start, a.text.length - tail];
  if (start < b.text.length - tail) b.mark = [start, b.text.length - tail];
}

/** Files written by a tool, rarely read. */
const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum|[^/]+\.lock|[^/]+\.min\.(js|css)|[^/]+\.map)$/;
/** A file with more changed lines than this starts folded, and so does what comes after this many in all. */
const FILE_LINES = 600;
const ALL_LINES = 3000;

/** The files to show folded at first: generated, removed, long, or after a lot already. */
export function foldedAtFirst(files: GhFile[]): string[] {
  let shown = 0;
  return files
    .filter((f) => {
      const lines = f.additions + f.deletions;
      if (GENERATED.test(f.path) || f.status === "removed" || lines > FILE_LINES || shown + lines > ALL_LINES) return true;
      shown += lines;
      return false;
    })
    .map((f) => f.path);
}

/** Why a file comes without its changes. */
export function noPatch(f: GhFile): string {
  if (f.additions + f.deletions > 0) return "Too many changes to show here.";
  if (f.status === "renamed") return "Renamed, its content unchanged.";
  if (f.status === "copied") return "Copied, its content unchanged.";
  return "A picture, another binary file or an empty one: nothing to show line by line.";
}

/** A file's review threads by the row they are on, and those whose line the changes no longer show. */
export function placeThreads(hunks: Hunk[], threads: GhReviewThread[]) {
  const byRow = new Map<DiffRow, GhReviewThread[]>();
  const loose: GhReviewThread[] = [];
  for (const t of threads) {
    const row = t.line === null ? undefined : hunks.flatMap((h) => h.rows).find((r) => (t.old_side ? r.old : r.new) === t.line);
    if (row) byRow.set(row, [...(byRow.get(row) ?? []), t]);
    else loose.push(t);
  }
  return { byRow, loose };
}
