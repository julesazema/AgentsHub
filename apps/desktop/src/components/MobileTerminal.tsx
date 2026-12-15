import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { request, setOutputSink } from "../daemon";
import type { SessionId } from "../protocol";
import { useApp } from "../store";
import { terminals } from "../terminals";
import { themeById } from "../themes";

const FONT = '"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", "Menlo", "Noto Sans Mono", monospace';
const LINE_HEIGHT = 1.15;
/** "Readable": a fixed size, the terminal then scrolls sideways. */
export const READABLE_FONT = 12;

/** Width of one cell for a 1px font, measured once. */
let cellRatio: number | null = null;
function cellWidthPerPx(): number {
  if (cellRatio === null) {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return 0.6;
    ctx.font = `100px ${FONT}`;
    cellRatio = ctx.measureText("W".repeat(10)).width / 1000 || 0.6;
  }
  return cellRatio;
}

interface Props {
  id: SessionId;
  /** Fit the session's width to the screen (else READABLE_FONT, scrolling sideways). */
  fitWidth: boolean;
  /** The visible lines changed (for the quick answers). */
  onScreen?: (t: Terminal) => void;
}

/**
 * A session's terminal on a phone. It keeps the session's own size (the desktop's),
 * so watching from the phone never rewraps the desktop's view; the font is scaled
 * to show its whole width. Keys come from the input bar, not from xterm's keyboard.
 */
export function MobileTerminal({ id, fitWidth, onScreen }: Props) {
  const outer = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const epoch = useApp((s) => s.epoch);
  const cols = useApp((s) => s.sessions[id]?.cols ?? 80);
  const rows = useApp((s) => s.sessions[id]?.rows ?? 24);
  const theme = useApp((s) => s.theme);
  const screenCb = useRef(onScreen);
  screenCb.current = onScreen;

  useEffect(() => {
    const info = useApp.getState().sessions[id];
    const t = new Terminal({
      fontFamily: FONT,
      fontSize: READABLE_FONT,
      lineHeight: LINE_HEIGHT,
      cols: info?.cols ?? 80,
      rows: info?.rows ?? 24,
      scrollback: 5000,
      cursorBlink: false,
      disableStdin: true, // typed from the input bar
      allowProposedApi: true,
      theme: themeById(useApp.getState().theme).terminal,
    });
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = "11";
    t.open(host.current!);
    // No on-screen keyboard when the terminal is tapped: the input bar types.
    t.textarea?.setAttribute("inputmode", "none");
    t.textarea?.setAttribute("tabindex", "-1");

    let timer: number | undefined;
    const parsed = t.onWriteParsed(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => screenCb.current?.(t), 120);
    });
    const unsink = setOutputSink(id, { data: (bytes) => t.write(bytes), reset: () => t.reset() });
    term.current = t;
    terminals.set(id, t);
    return () => {
      window.clearTimeout(timer);
      parsed.dispose();
      terminals.delete(id);
      unsink();
      request({ method: "detach", params: { session: id } }).catch(() => {});
      t.dispose();
      term.current = null;
    };
  }, [id]);

  // Attach at the session's own size (attaching resizes to the size given).
  useEffect(() => {
    const t = term.current;
    if (!t || epoch === 0) return;
    const info = useApp.getState().sessions[id];
    if (info) t.resize(info.cols, info.rows);
    request({ method: "attach", params: { session: id, cols: t.cols, rows: t.rows, redraw: true } }).catch((e) =>
      t.write(`\r\n\x1b[31m[AgentsHub] cannot attach: ${e}\x1b[0m\r\n`),
    );
  }, [id, epoch]);

  // Follow the session's size, whoever changed it, and fit the font to the width.
  useEffect(() => {
    const t = term.current;
    const el = outer.current;
    if (!t || !el) return;
    if (t.cols !== cols || t.rows !== rows) t.resize(cols, rows);
    const fit = () => {
      const width = el.clientWidth - 8;
      if (width <= 0) return;
      const size = fitWidth ? Math.max(3, Math.min(16, width / (cols * cellWidthPerPx()))) : READABLE_FONT;
      if (Math.abs((t.options.fontSize ?? 0) - size) > 0.05) t.options.fontSize = Math.floor(size * 10) / 10;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [cols, rows, fitWidth]);

  useEffect(() => {
    if (term.current) term.current.options.theme = themeById(theme).terminal;
  }, [theme]);

  return (
    <div className={`m-term${fitWidth ? " fit" : ""}`} ref={outer}>
      <div className="m-term-host" ref={host} />
    </div>
  );
}

/**
 * The numbered choices of a prompt at the bottom of the screen (claude's
 * "1. Yes / 2. Yes, and don't ask again / 3. No"), to answer with one tap.
 */
export function promptChoices(t: Terminal): { key: string; label: string }[] {
  const buffer = t.buffer.active;
  const found: { key: string; label: string }[] = [];
  // The screen, from the bottom: the last list of choices shown.
  for (let y = buffer.baseY + t.rows - 1; y >= buffer.baseY; y--) {
    const line = buffer.getLine(y)?.translateToString(true) ?? "";
    const m = /^\s*(?:[❯>›▸→]\s*)?(\d)[.)]\s+(.+?)\s*$/.exec(line.replace(/[│┃║|]/g, " "));
    if (!m) {
      if (found.length > 0 && found[0].key === "1") break;
      continue;
    }
    const key = m[1];
    if (found.length > 0 && Number(key) !== Number(found[0].key) - 1) {
      if (found[0].key === "1") break;
      found.length = 0;
    }
    found.unshift({ key, label: m[2].replace(/\s{2,}.*$/, "") });
  }
  return found.length >= 2 && found[0].key === "1" ? found : [];
}
