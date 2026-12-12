// Color themes: the interface (CSS variables) and the terminal palette together.
import type { ITheme } from "@xterm/xterm";

export interface Theme {
  id: string;
  name: string;
  description: string;
  light?: boolean;
  /** CSS variables without the leading "--". */
  ui: Record<string, string>;
  terminal: ITheme;
}

/** What each variable is for; every theme sets all of them. */
interface Ui {
  bg: string; // window and terminal background
  panel: string; // sidebar, tab bar, status bar, dialogs
  "panel-2": string; // inputs, buttons, selected rows
  raised: string; // hovered rows and cards
  border: string;
  "border-strong": string; // hovered borders
  text: string;
  muted: string;
  accent: string;
  "accent-fg": string; // text on an accent background
  working: string;
  waiting: string;
  "waiting-fg": string; // text on a waiting badge
  idle: string;
  starting: string;
  exited: string;
  danger: string;
  code: string; // monospace snippets (activity log)
  shadow: string;
  backdrop: string;
}

function theme(id: string, name: string, description: string, ui: Ui, terminal: ITheme, light = false): Theme {
  return { id, name, description, light, ui: ui as unknown as Record<string, string>, terminal };
}

export const THEMES: Theme[] = [
  theme(
    "midnight",
    "Midnight",
    "Deep navy, soft blue",
    {
      bg: "#0f1117",
      panel: "#141720",
      "panel-2": "#1b1f2a",
      raised: "#20253a",
      border: "#252a37",
      "border-strong": "#3a4152",
      text: "#d5d8e0",
      muted: "#7c8396",
      accent: "#7aa2f7",
      "accent-fg": "#0f1117",
      working: "#7aa2f7",
      waiting: "#e0af68",
      "waiting-fg": "#1b1408",
      idle: "#9ece6a",
      starting: "#7c8396",
      exited: "#4a5062",
      danger: "#f7768e",
      code: "#b9c0d0",
      shadow: "rgba(0, 0, 0, 0.5)",
      backdrop: "rgba(5, 6, 10, 0.6)",
    },
    {
      background: "#0f1117",
      foreground: "#d5d8e0",
      cursor: "#c0caf5",
      cursorAccent: "#0f1117",
      selectionBackground: "#33467c",
      black: "#1d2029",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#c0c4d0",
      brightBlack: "#565f89",
      brightRed: "#ff8fa3",
      brightGreen: "#b5e08a",
      brightYellow: "#f0c58a",
      brightBlue: "#9bb8ff",
      brightMagenta: "#cdb3ff",
      brightCyan: "#a3ddff",
      brightWhite: "#eef0f5",
    },
  ),
  theme(
    "ember",
    "Ember",
    "Warm graphite, coral",
    {
      bg: "#151413",
      panel: "#1b1a18",
      "panel-2": "#23211f",
      raised: "#2a2825",
      border: "#2f2c29",
      "border-strong": "#47423c",
      text: "#ebe4da",
      muted: "#968d81",
      accent: "#ef8a5e",
      "accent-fg": "#1a0f09",
      working: "#6fb3d2",
      waiting: "#e6bb63",
      "waiting-fg": "#1c1405",
      idle: "#a5c26f",
      starting: "#968d81",
      exited: "#57514a",
      danger: "#ec6a6a",
      code: "#d7c9b6",
      shadow: "rgba(0, 0, 0, 0.55)",
      backdrop: "rgba(8, 6, 4, 0.6)",
    },
    {
      background: "#151413",
      foreground: "#ebe4da",
      cursor: "#ef8a5e",
      cursorAccent: "#151413",
      selectionBackground: "#4a3a2e",
      black: "#2a2725",
      red: "#ea6962",
      green: "#a9b665",
      yellow: "#d8a657",
      blue: "#7daea3",
      magenta: "#d3869b",
      cyan: "#89b482",
      white: "#d4be98",
      brightBlack: "#7c6f64",
      brightRed: "#f2847e",
      brightGreen: "#bdcb7a",
      brightYellow: "#e8bb6f",
      brightBlue: "#93c2b7",
      brightMagenta: "#e19bb0",
      brightCyan: "#9fc898",
      brightWhite: "#f1e4cc",
    },
  ),
  theme(
    "fjord",
    "Fjord",
    "Cool slate, frost blue",
    {
      bg: "#1e232c",
      panel: "#232933",
      "panel-2": "#2a303c",
      raised: "#303745",
      border: "#353c4a",
      "border-strong": "#4c566a",
      text: "#e5e9f0",
      muted: "#8d96a8",
      accent: "#88c0d0",
      "accent-fg": "#1b2129",
      working: "#81a1c1",
      waiting: "#ebcb8b",
      "waiting-fg": "#2a2210",
      idle: "#a3be8c",
      starting: "#8d96a8",
      exited: "#56607a",
      danger: "#d0707a",
      code: "#d8dee9",
      shadow: "rgba(8, 10, 14, 0.5)",
      backdrop: "rgba(12, 14, 18, 0.55)",
    },
    {
      background: "#1e232c",
      foreground: "#e5e9f0",
      cursor: "#d8dee9",
      cursorAccent: "#1e232c",
      selectionBackground: "#434c5e",
      black: "#3b4252",
      red: "#bf616a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#616e88",
      brightRed: "#d0777f",
      brightGreen: "#b4cc9e",
      brightYellow: "#f0d6a0",
      brightBlue: "#94b2cf",
      brightMagenta: "#c3a1bd",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  ),
  theme(
    "aurora",
    "Aurora",
    "Deep violet, neon accents",
    {
      bg: "#12101b",
      panel: "#171423",
      "panel-2": "#1e1a2d",
      raised: "#251f38",
      border: "#2b2540",
      "border-strong": "#443a63",
      text: "#e4def2",
      muted: "#8c84a6",
      accent: "#c08bff",
      "accent-fg": "#160b26",
      working: "#6cc8ff",
      waiting: "#f6c36b",
      "waiting-fg": "#22180a",
      idle: "#7be0a3",
      starting: "#8c84a6",
      exited: "#4d4566",
      danger: "#ff7096",
      code: "#cfc6e6",
      shadow: "rgba(4, 2, 10, 0.6)",
      backdrop: "rgba(6, 4, 14, 0.6)",
    },
    {
      background: "#12101b",
      foreground: "#e4def2",
      cursor: "#c08bff",
      cursorAccent: "#12101b",
      selectionBackground: "#3d2f63",
      black: "#2a2540",
      red: "#ff7096",
      green: "#7be0a3",
      yellow: "#f6c36b",
      blue: "#8aa8ff",
      magenta: "#c08bff",
      cyan: "#6ce0f0",
      white: "#d6cfea",
      brightBlack: "#6a6188",
      brightRed: "#ff8fad",
      brightGreen: "#97ebb8",
      brightYellow: "#ffd48a",
      brightBlue: "#a5bdff",
      brightMagenta: "#d4acff",
      brightCyan: "#90ebf6",
      brightWhite: "#f4f0fc",
    },
  ),
  theme(
    "moss",
    "Moss",
    "Dark forest, mint",
    {
      bg: "#101513",
      panel: "#151b18",
      "panel-2": "#1b231f",
      raised: "#212b26",
      border: "#26302b",
      "border-strong": "#3a4a42",
      text: "#d9e3dd",
      muted: "#809189",
      accent: "#5fd4a3",
      "accent-fg": "#07140e",
      working: "#6cb6e0",
      waiting: "#e6c46a",
      "waiting-fg": "#1c1606",
      idle: "#a7d86c",
      starting: "#809189",
      exited: "#4a5a52",
      danger: "#ef7a76",
      code: "#c3d3ca",
      shadow: "rgba(0, 4, 2, 0.55)",
      backdrop: "rgba(2, 6, 4, 0.6)",
    },
    {
      background: "#101513",
      foreground: "#d9e3dd",
      cursor: "#5fd4a3",
      cursorAccent: "#101513",
      selectionBackground: "#2a4238",
      black: "#232c28",
      red: "#e67e80",
      green: "#a7c080",
      yellow: "#dbbc7f",
      blue: "#7fbbb3",
      magenta: "#d699b6",
      cyan: "#83c092",
      white: "#d3c6aa",
      brightBlack: "#5f6f67",
      brightRed: "#f09496",
      brightGreen: "#bad296",
      brightYellow: "#e8cc95",
      brightBlue: "#95cdc5",
      brightMagenta: "#e3afc8",
      brightCyan: "#99d2a6",
      brightWhite: "#ece3cc",
    },
  ),
  theme(
    "paper",
    "Paper",
    "Light, warm white",
    {
      bg: "#fbfaf7",
      panel: "#f2f0eb",
      "panel-2": "#e9e6e0",
      raised: "#ffffff",
      border: "#dedad2",
      "border-strong": "#c3bdb2",
      text: "#2a2926",
      muted: "#77726a",
      accent: "#2f6bdc",
      "accent-fg": "#ffffff",
      working: "#2f6bdc",
      waiting: "#b7780f",
      "waiting-fg": "#ffffff",
      idle: "#3b8a4a",
      starting: "#9a948a",
      exited: "#b8b2a8",
      danger: "#c8394b",
      code: "#3d3a35",
      shadow: "rgba(60, 50, 30, 0.14)",
      backdrop: "rgba(40, 36, 30, 0.28)",
    },
    {
      background: "#fbfaf7",
      foreground: "#2a2926",
      cursor: "#2f6bdc",
      cursorAccent: "#fbfaf7",
      selectionBackground: "#cfdcf5",
      black: "#3c3a36",
      red: "#c8394b",
      green: "#3b8a4a",
      yellow: "#a8700c",
      blue: "#2f6bdc",
      magenta: "#8b46c9",
      cyan: "#13808a",
      white: "#a9a49b",
      brightBlack: "#77726a",
      brightRed: "#d9566a",
      brightGreen: "#4c9d5b",
      brightYellow: "#c08515",
      brightBlue: "#4a82e6",
      brightMagenta: "#9d5fd8",
      brightCyan: "#1f96a1",
      brightWhite: "#d6d1c7",
    },
    true,
  ),
];

export const DEFAULT_THEME = "midnight";

export function themeById(id: string | null | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Sets the CSS variables of a theme on the page. */
export function applyTheme(id: string) {
  const t = themeById(id);
  const root = document.documentElement;
  for (const [key, value] of Object.entries(t.ui)) root.style.setProperty(`--${key}`, value);
  root.style.colorScheme = t.light ? "light" : "dark";
  root.dataset.theme = t.id;
}
