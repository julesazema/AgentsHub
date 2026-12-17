// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { featureIcons, parseNotes } from "./releaseNotes.ts";

test("the written format: headline, intro, features, also, sections", () => {
  const notes = parseNotes(`AgentsHub is now Pastre
Occitan for "the shepherd". Your sessions come along.

- **Updates by themselves**: installed the next time Pastre starts,
  with no password.
- **From your phone**. A notification when a version is ready.
- On Arch, \`pastre-bin\` replaces \`agentshub-bin\`.

### Fixed
- An agent's own listening socket no longer shows up as a dev server.
- Tabs keep their order.`);
  assert.equal(notes.headline, "AgentsHub is now Pastre");
  assert.equal(notes.intro, 'Occitan for "the shepherd". Your sessions come along.');
  assert.deepEqual(notes.features, [
    { title: "Updates by themselves", text: "Installed the next time Pastre starts, with no password." },
    { title: "From your phone", text: "A notification when a version is ready." },
  ]);
  assert.deepEqual(notes.also, ["On Arch, `pastre-bin` replaces `agentshub-bin`."]);
  assert.deepEqual(notes.sections, [
    {
      title: "Fixed",
      items: ["An agent's own listening socket no longer shows up as a dev server.", "Tabs keep their order."],
    },
  ]);
});

test("the 0.2.0 notes, written before the format", () => {
  const notes = parseNotes(`AgentsHub is now Pastre (Occitan for "the shepherd").

- New name and icon: the commands are \`pastre\` and \`pastred\`.
- What's new: read the notes before installing.
- On Arch, \`pastre-bin\` replaces \`agentshub-bin\`.`);
  assert.equal(notes.headline, 'AgentsHub is now Pastre (Occitan for "the shepherd")');
  assert.equal(notes.intro, null);
  assert.deepEqual(
    notes.features.map((f) => f.title),
    ["New name and icon", "What's new"],
  );
  assert.equal(notes.features[0].text, "The commands are `pastre` and `pastred`.");
  assert.equal(notes.also.length, 1);
});

test("plain bullets only: no headline, all in also", () => {
  const notes = parseNotes("- Faster startup\n- Run `a: b` in a shell");
  assert.equal(notes.headline, null);
  assert.deepEqual(notes.features, []);
  assert.deepEqual(notes.also, ["Faster startup", "Run `a: b` in a shell"]);
});

test("a Markdown heading as the headline, a smaller one as a section", () => {
  assert.equal(parseNotes("# Faster sessions\n\n- **Speed**: x").headline, "Faster sessions");
  const fixes = parseNotes("### Fixed\n- A crash");
  assert.equal(fixes.headline, null);
  assert.deepEqual(fixes.sections, [{ title: "Fixed", items: ["A crash"] }]);
});

test("icons follow the words, each used once", () => {
  assert.deepEqual(
    featureIcons([
      { title: "From your phone", text: "" },
      { title: "Updates by themselves", text: "" },
      { title: "What's new", text: "before installing an update" },
      { title: "Quieter", text: "fewer notifications" },
      { title: "Something", text: "else" },
    ]),
    ["phone", "download", "sparkles", "bell", "sparkles"],
  );
});
