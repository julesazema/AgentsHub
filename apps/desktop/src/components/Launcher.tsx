import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronRight } from "lucide-react";
import { IS_DESKTOP } from "../platform";
import { launch, lastProfileName } from "../actions";
import { joinArgs, splitArgs } from "../args";
import { recentDirs, repoInfo } from "../daemon";
import {
  AGENT_LABEL,
  profileSpec,
  type LaunchSpec,
  type Profile,
  type RecentDir,
  type RepoInfo,
} from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

function commandPreview(spec: LaunchSpec): string {
  const program =
    spec.agent === "custom"
      ? spec.command?.length
        ? []
        : ["$SHELL"]
      : [spec.agent];
  const parts = [...program, ...(spec.command ?? []), ...(spec.args ?? [])];
  return joinArgs(parts.filter((p) => p !== undefined));
}

const WORKTREE_KEY = "agentshub.useWorktree";
const ADVANCED_KEY = "agentshub.launcherAdvanced";

/** "Claude Opus" → "claude-opus" */
function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "agent"
  );
}

function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function Launcher() {
  const profiles = useApp((s) => s.profiles);
  const profilesError = useApp((s) => s.profilesError);
  const [preset] = useState(() => useApp.getState().launcherPreset);
  const [selected, setSelected] = useState(() => {
    const wanted = preset?.profile ?? lastProfileName();
    return Math.max(
      0,
      profiles.findIndex((p) => p.name === wanted),
    );
  });
  const presetCwd = preset?.cwd;
  const [dirs, setDirs] = useState<RecentDir[]>([]);
  const [cwd, setCwd] = useState(presetCwd ?? "");
  const [repo, setRepo] = useState<RepoInfo | null>(null);
  const [useWorktree, setUseWorktree] = useState(
    () => !presetCwd && localStorage.getItem(WORKTREE_KEY) === "1",
  );
  const [branch, setBranch] = useState("");
  const [base, setBase] = useState("");
  const [suffix] = useState(() => Math.random().toString(16).slice(2, 6));
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const [advanced, setAdvanced] = useState(
    () => localStorage.getItem(ADVANCED_KEY) === "1",
  );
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
    useApp.setState({ launcherPreset: null });
  }, []);

  // Is the folder in a git repository? (debounced while typing)
  useEffect(() => {
    const path = cwd.trim();
    if (!path) {
      setRepo(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      repoInfo(path)
        .then((r) => {
          if (stale) return;
          setRepo(r);
          setBase((b) =>
            r && r.branches.includes(b) ? b : (r?.head ?? r?.branches[0] ?? ""),
          );
        })
        .catch(() => !stale && setRepo(null));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [cwd]);

  const profile: Profile | undefined =
    profiles[Math.min(selected, profiles.length - 1)];
  const suggestedBranch = `${slug(profile?.name ?? "agent")}-${suffix}`;
  const worktree =
    repo && useWorktree
      ? { branch: branch.trim() || suggestedBranch, base: base || null }
      : null;
  const spec = profile
    ? { ...profileSpec(profile, cwd.trim(), splitArgs(extra)), worktree }
    : null;
  const close = () => useApp.setState({ launcherOpen: false });
  const placement = preset?.placement;
  const modalTitle =
    placement?.kind === "split"
      ? `New session — split ${placement.side === "right" || placement.side === "left" ? "side by side" : "below"}`
      : "New session";
  const toggleAdvanced = () => {
    setAdvanced(!advanced);
    localStorage.setItem(ADVANCED_KEY, advanced ? "0" : "1");
  };
  // What advanced settings change, shown on their folded header.
  const changed = [
    name.trim() && "tab name",
    extra.trim() && "arguments",
    worktree && (branch.trim() || (repo && base !== repo.head)) && "branch",
  ].filter(Boolean);
  const toggleWorktree = (on: boolean) => {
    setUseWorktree(on);
    localStorage.setItem(WORKTREE_KEY, on ? "1" : "0");
  };

  const browse = async () => {
    const dir = await open({
      directory: true,
      defaultPath: cwd || undefined,
      title: "Project folder",
    });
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
      await launch({ ...spec, name: name.trim() || null }, preset?.placement);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  // Alt+1…9 picks a profile from anywhere in the dialog; Alt+W toggles the worktree.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey && e.key.toLowerCase() === "w" && repo) {
      e.preventDefault();
      toggleWorktree(!useWorktree);
      return;
    }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5)) - 1;
      if (n < profiles.length) {
        e.preventDefault();
        setSelected(n);
      }
    }
  };

  return (
    <Modal title={modalTitle} onClose={close}>
      <form
        className="launcher"
        onKeyDown={onKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <span>Agent</span>
          {profilesError && <div className="form-error">{profilesError}</div>}
          <div className="profile-pills" role="radiogroup" aria-label="Agent">
            {profiles.map((p, i) => (
              <button
                key={p.name}
                type="button"
                role="radio"
                aria-checked={i === selected}
                className={`profile-pill${i === selected ? " selected" : ""}`}
                onClick={() => setSelected(i)}
                title={`${AGENT_LABEL[p.agent]}${p.model ? ` · ${p.model}` : ""}${i < 9 ? ` (Alt+${i + 1})` : ""}`}
              >
                <span className={`agent-dot ${p.agent}`} />
                {p.name}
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
            {IS_DESKTOP && (
              <button type="button" onClick={browse}>
                Browse…
              </button>
            )}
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

        {repo && (
          <label
            className="toggle"
            title={`Alt+W. The agent works on its own branch and checkout, next to ${shortPath(repo.root)}; when you close it, you merge, keep or delete it.`}
          >
            <input
              type="checkbox"
              checked={useWorktree}
              onChange={(e) => toggleWorktree(e.target.checked)}
            />
            <span>
              In a new git worktree{" "}
              <span className="toggle-hint inline">
                its own branch and checkout
              </span>
            </span>
          </label>
        )}

        <div className={`advanced${advanced ? " open" : ""}`}>
          <button
            type="button"
            className="advanced-head"
            aria-expanded={advanced}
            onClick={toggleAdvanced}
          >
            <ChevronRight size={14} />
            Advanced settings
            {!advanced && changed.length > 0 && (
              <span className="advanced-changed">{changed.join(", ")}</span>
            )}
          </button>
          {advanced && (
            <div className="advanced-body">
              <div className="field-pair">
                <label className="field">
                  <span>Tab name</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      profile
                        ? `${profile.name} · ${shortPath(cwd) || "…"}`
                        : ""
                    }
                  />
                </label>
                <label className="field">
                  <span>
                    {profile?.agent === "custom"
                      ? "Extra arguments"
                      : "Extra arguments (this time only)"}
                  </span>
                  <input
                    value={extra}
                    onChange={(e) => setExtra(e.target.value)}
                    spellCheck={false}
                    placeholder="--verbose"
                  />
                </label>
              </div>

              {worktree && repo && (
                <div className="field-pair">
                  <label className="field">
                    <span>Worktree branch</span>
                    <input
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder={suggestedBranch}
                      spellCheck={false}
                    />
                  </label>
                  <label className="field">
                    <span>Starting from</span>
                    <select
                      value={base}
                      onChange={(e) => setBase(e.target.value)}
                    >
                      {repo.branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                          {b === repo.head ? " (current)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {spec && (
                <div className="command-preview" title="Command that will run">
                  <span className="muted">$</span> {commandPreview(spec)}
                  {spec.env && Object.keys(spec.env).length > 0 && (
                    <span className="muted">
                      {" "}
                      · env {Object.keys(spec.env).join(", ")}
                    </span>
                  )}
                </div>
              )}

              <button
                type="button"
                className="link advanced-profiles"
                onClick={() =>
                  useApp.setState({ launcherOpen: false, profilesOpen: true })
                }
              >
                Edit agent profiles (model, arguments, environment)…
              </button>
            </div>
          )}
        </div>

        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !profile}>
            {busy && worktree
              ? "Creating worktree…"
              : `Start ${profile?.name ?? ""}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
