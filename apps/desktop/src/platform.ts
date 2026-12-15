import { useEffect, useState } from "react";

// Where the UI runs: in the desktop app (Tauri), or in a browser over remote access.

/** True in the desktop app (and the design preview, which fakes it). */
export const IS_DESKTOP = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Said when a desktop-only action is asked for in a browser. */
export const DESKTOP_ONLY = "Only in AgentsHub on the computer itself.";

/** `agentshub.uiLayout`: "mobile" or "desktop" forces one; otherwise narrow browsers get the mobile one. */
export const LAYOUT_KEY = "agentshub.uiLayout";
const NARROW = "(max-width: 760px)";

function mobileNow(): boolean {
  const forced = localStorage.getItem(LAYOUT_KEY);
  if (forced === "mobile") return true;
  if (forced === "desktop" || IS_DESKTOP) return false;
  return window.matchMedia(NARROW).matches;
}

/** Whether to show the phone layout; follows rotations and window resizes. */
export function useMobileLayout(): boolean {
  const [mobile, setMobile] = useState(mobileNow);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setMobile(mobileNow());
    query.addEventListener("change", update);
    window.addEventListener(LAYOUT_CHANGED, update);
    return () => {
      query.removeEventListener("change", update);
      window.removeEventListener(LAYOUT_CHANGED, update);
    };
  }, []);
  return mobile;
}

const LAYOUT_CHANGED = "agentshub-layout";

/** Switches between the phone and the desktop layout in this browser. */
export function setLayout(layout: "mobile" | "desktop" | null) {
  if (layout) localStorage.setItem(LAYOUT_KEY, layout);
  else localStorage.removeItem(LAYOUT_KEY);
  window.dispatchEvent(new Event(LAYOUT_CHANGED));
}

/** How the phone shows claude sessions: its terminal, or the conversation. */
export type PhoneView = "terminal" | "chat";
const PHONE_VIEW_KEY = "agentshub.phoneView";

export function phoneView(): PhoneView {
  return localStorage.getItem(PHONE_VIEW_KEY) === "chat" ? "chat" : "terminal";
}

export function setPhoneView(view: PhoneView) {
  localStorage.setItem(PHONE_VIEW_KEY, view);
}
