import { useEffect } from "react";
import { useApp } from "../store";

/** Seconds a message stays: longer when it offers to undo something. */
const PLAIN_MS = 4000;
const ACTION_MS = 8000;

/** The short message at the bottom (`toast` in the store), which goes away by itself. */
export function Toast() {
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => useApp.setState((s) => (s.toast === toast ? { toast: null } : {})),
      typeof toast === "string" ? PLAIN_MS : ACTION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [toast]);
  if (!toast) return null;
  if (typeof toast === "string") {
    return (
      <div className="toast" role="status">
        {toast}
      </div>
    );
  }
  return (
    <div className="toast with-action" role="status">
      <span>{toast.text}</span>
      <button
        className="toast-action"
        onClick={() => {
          useApp.setState({ toast: null });
          toast.action.run();
        }}
      >
        {toast.action.label}
      </button>
    </div>
  );
}
