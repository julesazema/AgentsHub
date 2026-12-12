import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { launch, recentDirs } from "../actions";
import { AGENT_LABEL, type AgentKind, type LaunchSpec } from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

const AGENTS: AgentKind[] = ["claude", "agy", "custom"];

/** Splits a command line on whitespace, honoring single and double quotes. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let any = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      any = true;
    } else if (/\s/.test(ch)) {
      if (cur || any) out.push(cur);
      cur = "";
      any = false;
    } else {
      cur += ch;
    }
  }
  if (cur || any) out.push(cur);
  return out;
}

export function Launcher() {
  const recents = useMemo(recentDirs, []);
  const [agent, setAgent] = useState<AgentKind>(() => (localStorage.getItem("agentshub.lastAgent") as AgentKind) || "claude");
  const [cwd, setCwd] = useState(recents[0] ?? "");
  const [name, setName] = useState("");
  const [args, setArgs] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cwdInput = useRef<HTMLInputElement>(null);

  useEffect(() => cwdInput.current?.focus(), []);

  const close = () => useApp.setState({ launcherOpen: false });

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: cwd || undefined, title: "Project folder" });
    if (typeof dir === "string") setCwd(dir);
  };

  const submit = async () => {
    if (!cwd.trim()) {
      setError("Choose a folder.");
      return;
    }
    const spec: LaunchSpec = { agent, cwd: cwd.trim(), name: name.trim() || null };
    const parsed = splitArgs(args);
    if (agent === "custom") spec.command = parsed;
    else spec.args = parsed;
    setBusy(true);
    setError(null);
    try {
      localStorage.setItem("agentshub.lastAgent", agent);
      await launch(spec);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title="New session" onClose={close}>
      <form
        className="launcher"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="segmented" role="radiogroup" aria-label="Agent">
          {AGENTS.map((a, i) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={agent === a}
              className={agent === a ? "selected" : ""}
              title={`Alt+${i + 1}`}
              onClick={() => setAgent(a)}
            >
              {AGENT_LABEL[a]}
            </button>
          ))}
        </div>

        <label className="field">
          <span>Folder</span>
          <div className="field-row">
            <input
              ref={cwdInput}
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/path/to/project"
              spellCheck={false}
              onKeyDown={(e) => {
                const n = Number(e.key);
                if (e.altKey && n >= 1 && n <= AGENTS.length) {
                  e.preventDefault();
                  setAgent(AGENTS[n - 1]);
                }
              }}
            />
            <button type="button" onClick={browse}>
              Browse…
            </button>
          </div>
        </label>

        {recents.length > 0 && (
          <div className="recents">
            {recents.slice(0, 6).map((dir) => (
              <button type="button" key={dir} className={dir === cwd ? "selected" : ""} onClick={() => setCwd(dir)} title={dir}>
                {dir.split("/").filter(Boolean).pop() ?? dir}
              </button>
            ))}
          </div>
        )}

        <label className="field">
          <span>Name (optional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="claude · my-project" />
        </label>

        <label className="field">
          <span>{agent === "custom" ? "Command (empty: your shell)" : "Extra arguments"}</span>
          <input
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            spellCheck={false}
            placeholder={agent === "custom" ? "htop" : agent === "claude" ? "--model opus" : "--mode plan"}
          />
        </label>

        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Start {AGENT_LABEL[agent]}
          </button>
        </div>
      </form>
    </Modal>
  );
}
