// Release notes, as written in the release's tag (they also show on GitHub):
//
//   AgentsHub is now Pastre                          ← headline (first line)
//   Your sessions, settings and phones come along.   ← intro (the rest of that paragraph)
//
//   - **Updates by themselves**: installed at the next start, with no password.   ← features
//   - From your phone: a notification when a version is ready.                    ← also a feature
//   - On Arch, `pastre-bin` replaces `agentshub-bin`.                             ← no title: "also"
//
//   ### Fixed                                         ← a section: its bullets, listed after
//   - An agent's own listening socket no longer shows up as a dev server.
//
// The update dialog shows the headline in a banner, the features as cards, then the rest.

export interface Feature {
  title: string;
  /** Inline Markdown. */
  text: string;
}

export interface NotesSection {
  title: string;
  items: string[];
}

export interface ParsedNotes {
  headline: string | null;
  intro: string | null;
  features: Feature[];
  /** Bullets without a title. */
  also: string[];
  sections: NotesSection[];
}

/** A title before a colon is short and plain: "From your phone: …", not "Run `a: b` …". */
const TITLED = /^\*\*(.+?)\*\*[:.]?\s*(.*)$|^([^:`*[\]]{1,40}):\s+(.+)$/;

export function parseNotes(notes: string): ParsedNotes {
  const parsed: ParsedNotes = { headline: null, intro: null, features: [], also: [], sections: [] };
  let section: NotesSection | null = null;
  const intro: string[] = [];
  let introDone = false;
  // Where a wrapped bullet's next line goes.
  let wrap: ((line: string) => void) | null = null;
  const add = (list: string[], item: string) => {
    list.push(item);
    wrap = (line) => (list[list.length - 1] += ` ${line}`);
  };

  for (const raw of notes.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (parsed.headline !== null) introDone = true;
      wrap = null;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    // "# Title" is the headline; "### Fixed", a section.
    if (heading && heading[1] === "#" && parsed.headline === null) {
      parsed.headline = heading[2].trim();
      continue;
    }
    if (heading) {
      section = { title: heading[2].trim(), items: [] };
      parsed.sections.push(section);
      introDone = true;
      wrap = null;
      continue;
    }
    if (bullet) {
      introDone = true;
      const item = bullet[1].trim();
      if (section) {
        add(section.items, item);
        continue;
      }
      const titled = TITLED.exec(item);
      if (titled) {
        const title = (titled[1] ?? titled[3]).trim();
        const text = (titled[2] ?? titled[4] ?? "").trim();
        const feature = { title: title.replace(/[:.]$/, ""), text: capitalize(text) };
        parsed.features.push(feature);
        wrap = (line) => (feature.text = `${feature.text} ${line}`.trim());
      } else {
        add(parsed.also, item);
      }
      continue;
    }
    // A wrapped bullet goes on; any other text before the bullets is the headline, then the intro.
    if (wrap) {
      wrap(line);
    } else if (parsed.headline === null) {
      parsed.headline = line.replace(/\.$/, "");
    } else if (!introDone) {
      intro.push(line);
    } else if (section) {
      add(section.items, line);
    } else {
      add(parsed.also, line);
    }
  }
  parsed.intro = intro.length ? intro.join(" ") : null;
  return parsed;
}

function capitalize(text: string): string {
  return text && text[0] !== "`" ? text[0].toUpperCase() + text.slice(1) : text;
}

/** An icon name for a feature, from its words. */
export type FeatureIcon = "phone" | "download" | "bell" | "terminal" | "wrench" | "globe" | "tag" | "package" | "sparkles";

const ICONS: [RegExp, FeatureIcon][] = [
  [/\b(phone|mobile|iphone|android)\b/, "phone"],
  [/\bnotif/, "bell"],
  [/\b(updat|install|download|version)/, "download"],
  [/\b(command|cli|terminal|shell)/, "terminal"],
  [/\b(port|preview|browser|web|server)/, "globe"],
  [/\b(fix|bug|crash)/, "wrench"],
  [/\b(name|icon|logo|rename)/, "tag"],
  [/\b(arch|aur|package|deb|appimage)\b/, "package"],
];

/** An icon for each feature, from its title, else its text; never twice the same one. */
export function featureIcons(features: Feature[]): FeatureIcon[] {
  const used = new Set<FeatureIcon>();
  return features.map((feature) => {
    for (const words of [feature.title, feature.text]) {
      const lower = words.toLowerCase();
      const icon = ICONS.find(([re, icon]) => !used.has(icon) && re.test(lower))?.[1];
      if (icon) {
        used.add(icon);
        return icon;
      }
    }
    return "sparkles";
  });
}
