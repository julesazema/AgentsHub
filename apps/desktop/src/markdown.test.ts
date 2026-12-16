// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeFile, parseBlocks } from "./markdown.ts";

test("splits an answer into blocks", () => {
  const text = [
    "## Plan",
    "",
    "First a paragraph",
    "on two lines.",
    "",
    "1. one",
    "2. two",
    "   continued",
    "- a",
    "- b",
    "",
    "```rust",
    "fn main() {}",
    "",
    "```",
    "> quoted",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "---",
    "End.",
  ].join("\n");
  assert.deepEqual(parseBlocks(text), [
    { kind: "heading", level: 2, text: "Plan" },
    { kind: "para", text: "First a paragraph\non two lines." },
    { kind: "list", ordered: true, items: ["one", "two\ncontinued"] },
    { kind: "list", ordered: false, items: ["a", "b"] },
    { kind: "code", lang: "rust", text: "fn main() {}\n" },
    { kind: "quote", text: "quoted" },
    { kind: "table", text: "| A | B |\n| 1 | 2 |" },
    { kind: "rule" },
    { kind: "para", text: "End." },
  ]);
});

test("an unclosed code block runs to the end", () => {
  assert.deepEqual(parseBlocks("```\nstill writing"), [{ kind: "code", lang: "", text: "still writing" }]);
});

test("file names in the text are recognized, other code is not", () => {
  for (const yes of ["src/app.ts", "crates/daemon/src/hub.rs:42", "./run", "~/notes/todo", "/etc/hosts", "Cargo.toml", "a.test.ts:3:9"]) {
    assert.ok(looksLikeFile(yes), yes);
  }
  for (const no of ["useApp.getState", "v0.1.5", "src/", "https://x.dev/a.ts", "npm test", "a/b c", "x", "1.5", "C:"]) {
    assert.ok(!looksLikeFile(no), no);
  }
});
