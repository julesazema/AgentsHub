// Where the UI runs: in the desktop app (Tauri), or in a browser over remote access.

/** True in the desktop app (and the design preview, which fakes it). */
export const IS_DESKTOP = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Said when a desktop-only action is asked for in a browser. */
export const DESKTOP_ONLY = "Only in AgentsHub on the computer itself.";
