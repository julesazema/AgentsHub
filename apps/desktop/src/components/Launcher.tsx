import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { launch, lastProfileName } from "../actions";
import { joinArgs, splitArgs } from "../args";
import { recentDirs } from "../daemon";
import { AGENT_LABEL, profileSpec, type LaunchSpec, type Profile, type RecentDir } from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

function commandPreview(spec: LaunchSpec): string {
  const program = spec.agent === "custom" ? (spec.command?.length ? [] : ["$SHELL"]) : [spec.agent];
  const parts = [...program, ...(spec.command ?? []), ...(spec.args ?? [])];
  return joinArgs(parts.filter((p) => p !== undefined));
}

function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function Launcher() {
  const profiles = useApp((s) => s.profiles);
  const profilesError = useApp((s) => s.profilesError);
  const [selected, setSelected] = useState(() => {
    const last = lastProfileName();
    return Math.max(0, profiles.findIndex((p) => p.name === last));
  });
  const [dirs, setDirs] = useState<RecentDir[]>([]);
  const [cwd, setCwd] = useState("");
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cwdInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    recentDirs()
      .then((d) => {
        setDirs(d);
        setCwd((current) => current || d[0]?.path || "");
      })
      .catch(() => {});
    cwdInput.current?.focus();
  }, []);

  const profile: Profile | undefined = profiles[Math.min(selected, profiles.length - 1)];
  const spec = profile ? profileSpec(profile, cwd.trim(), splitArgs(extra)) : null;
  const close = () => useApp.setState({ launcherOpen: false });

  const browse = async () => {
    const dir = await open({ directory: true, defaultPath: cwd || undefined, title: "Project folder" });
    if (typeof dir === "string") setCwd(dir);
  };

  const submit = async () => {
    if (!spec) return;
    if (!spec.cwd) {
      setError("Choose a folder.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await launch({ ...spec, name: name.trim() || null });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  // Alt+1…9 picks a profile from anywhere in the dialog.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5)) - 1;
      if (n < profiles.length) {
        e.preventDefault();
        setSelected(n);
      }
    }
  };

  return (
    <Modal title="New session" onClose={close}>
      <form
        className="launcher"
        onKeyDown={onKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <span className="field-label-row">
            <span>Profile</span>
            <button type="button" className="link" onClick={() => useApp.setState({ launcherOpen: false, profilesOpen: true })}>
              Edit profiles…
            </button>
          </span>
          {profilesError && <div className="form-error">{profilesError}</div>}
          <div className="profile-grid" role="radiogroup" aria-label="Profile">
            {profiles.map((p, i) => (
              <button
                key={p.name}
                type="button"
                role="radio"
                aria-checked={i === selected}
                className={`profile-card${i === selected ? " selected" : ""}`}
                onClick={() => setSelected(i)}
                title={i < 9 ? `Alt+${i + 1}` : undefined}
              >
                <span className={`agent-badge ${p.agent}`}>{AGENT_LABEL[p.agent]}</span>
                <span className="profile-name">{p.name}</span>
                {p.model && <span className="profile-model">{p.model}</span>}
              </button>
            ))}
          </div>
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
            />
            <button type="button" onClick={browse}>
              Browse…
            </button>
          </div>
        </label>

        {dirs.length > 0 && (
          <div className="recents">
            {dirs.slice(0, 8).map((d) => (
              <button
                type="button"
                key={d.path}
                className={d.path === cwd ? "selected" : ""}
                onClick={() => setCwd(d.path)}
                title={d.path}
              >
                {shortPath(d.path)}
              </button>
            ))}
          </div>
        )}

        <div className="field-pair">
          <label className="field">
            <span>Tab name (optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={profile ? `${profile.name} · ${shortPath(cwd) || "…"}` : ""} />
          </label>
          <label className="field">
            <span>{profile?.agent === "custom" ? "Extra arguments" : "Extra arguments (this time only)"}</span>
            <input value={extra} onChange={(e) => setExtra(e.target.value)} spellCheck={false} placeholder="--verbose" />
          </label>
        </div>

        {spec && (
          <div className="command-preview" title="Command that will run">
            <span className="muted">$</span> {commandPreview(spec)}
            {spec.env && Object.keys(spec.env).length > 0 && (
              <span className="muted"> · env {Object.keys(spec.env).join(", ")}</span>
            )}
          </div>
        )}

        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !profile}>
            Start {profile?.name ?? ""}
          </button>
        </div>
      </form>
    </Modal>
  );
}
