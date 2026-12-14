import { useEffect, useState } from "react";
import { agyHooks, getSettings, setSettings, shellSetting, usage } from "../daemon";
import { AGENT_LABEL, type AgentKind, type AppSettings, type ShellSetting } from "../protocol";
import { useApp } from "../store";
import { checkForUpdate, offerUpdate } from "../updates";
import { Modal } from "./Modal";
import { SelectionStylePicker, TabStylePicker, ThemePicker } from "./ThemePicker";

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={`toggle${disabled ? " disabled" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="toggle-hint">{hint}</span>}
      </span>
    </label>
  );
}

/** The shell of shell sessions, kept by the daemon (so `ahub new shell` uses it too). */
function ShellPicker() {
  const [shell, setShell] = useState<ShellSetting | null>(null);
  // Typing a path of one's own ("Other…"), before it is applied.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    shellSetting(null)
      .then((s) => {
        setShell(s);
        if (s.chosen && !s.available.includes(s.chosen)) setDraft(s.chosen);
      })
      .catch((e) => setError(String(e)));
  }, []);

  const choose = async (value: string) => {
    setError(null);
    try {
      setShell(await shellSetting(value));
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  };

  if (!shell) return error ? <div className="form-error">{error}</div> : null;
  const selected = draft !== null ? "other" : (shell.chosen ?? "");
  const applyDraft = () => {
    const value = draft?.trim() ?? "";
    if (!value) setDraft(null);
    else if (value !== shell.chosen) choose(value);
  };

  return (
    <>
      <label className="field">
        <span>Shell sessions start</span>
        <select
          value={selected}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "other") {
              setDraft(shell.chosen ?? "");
            } else {
              setDraft(null);
              choose(value);
            }
          }}
        >
          <option value="">Your login shell ({shell.login})</option>
          {shell.available.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
          <option value="other">Other…</option>
        </select>
      </label>
      {draft !== null && (
        <input
          value={draft}
          placeholder="A path, or a command found in PATH"
          spellCheck={false}
          autoFocus={!shell.chosen}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={applyDraft}
          onKeyDown={(e) => e.key === "Enter" && applyDraft()}
        />
      )}
      {error && <div className="form-error">{error}</div>}
      <p className="muted small">
        For new shell sessions and profiles with no command, in the app and with <code>ahub new shell</code>. Agents are
        not affected.
      </p>
    </>
  );
}

export function Settings() {
  const [settings, setLocal] = useState<AppSettings | null>(null);
  const [agy, setAgy] = useState<{ installed: boolean; path: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [installed, setInstalled] = useState<AgentKind[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);
  const close = () => useApp.setState({ settingsOpen: false });

  const checkNow = async () => {
    setChecking(true);
    setChecked(null);
    try {
      const info = await checkForUpdate();
      if (info) {
        close();
        offerUpdate(info);
      } else {
        setChecked("AgentsHub is up to date (development builds never update).");
      }
    } catch (e) {
      setChecked(`Could not check: ${e}`);
    }
    setChecking(false);
  };

  useEffect(() => {
    getSettings().then(setLocal).catch((e) => setError(String(e)));
    agyHooks(null).then(setAgy).catch((e) => setError(String(e)));
    usage()
      .then((agents) => setInstalled(agents.map((a) => a.agent)))
      .catch(() => setInstalled([]));
  }, []);

  // Settings apply immediately.
  const change = (patch: Partial<AppSettings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setLocal(next);
    setSettings(next).catch((e) => setError(String(e)));
  };

  const toggleAgy = async (enable: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setAgy(await agyHooks(enable));
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };

  return (
    <Modal title="Settings" onClose={close} wide>
      {settings && (
        <div className="settings">
          <section>
            <h3>Appearance</h3>
            <ThemePicker />
            <p className="muted small">Tabs</p>
            <TabStylePicker />
            <p className="muted small">Sidebar: the session in view</p>
            <SelectionStylePicker />
          </section>
          <section>
            <h3>Files</h3>
            <label className="field">
              <span>Open files with</span>
              <input
                value={settings.editor}
                placeholder="The default app for each file"
                spellCheck={false}
                onChange={(e) => change({ editor: e.target.value })}
              />
            </label>
            <p className="muted small">
              A command such as <code>code -g</code> or <code>gnome-text-editor</code>; the file's path is added at the end, or
              where you write <code>{"{file}"}</code>.
            </p>
          </section>
          <section>
            <h3>Shell</h3>
            <ShellPicker />
          </section>
          <section>
            <h3>Desktop notifications</h3>
            <Toggle label="Show notifications" checked={settings.notifications} onChange={(v) => change({ notifications: v })} />
            <div className="settings-indent">
              <Toggle
                label="When an agent waits for you"
                hint="permission prompts, questions"
                checked={settings.notify_waiting}
                disabled={!settings.notifications}
                onChange={(v) => change({ notify_waiting: v })}
              />
              <Toggle
                label="When an agent finishes its turn"
                checked={settings.notify_finished}
                disabled={!settings.notifications}
                onChange={(v) => change({ notify_finished: v })}
              />
              <Toggle
                label="When a session exits with an error"
                checked={settings.notify_crashed}
                disabled={!settings.notifications}
                onChange={(v) => change({ notify_crashed: v })}
              />
            </div>
            <p className="muted small">Not shown for the tab you are looking at. Click a notification to open its session.</p>
          </section>

          <section>
            <h3>Window</h3>
            <Toggle
              label="Closing the window keeps AgentsHub in the tray"
              hint="sessions always keep running in the daemon either way"
              checked={settings.close_to_tray}
              onChange={(v) => change({ close_to_tray: v })}
            />
          </section>

          <section>
            <h3>Usage in the sidebar</h3>
            <p className="muted small">
              Tokens counted from each agent's own logs (today and the last 7 days), and Claude's plan limits (the same
              as <code>/usage</code>, read with the account claude is signed in with). The gauge button at the bottom of
              the sidebar shows or hides them; choose the agents here.
            </p>
            {installed === null ? null : installed.length === 0 ? (
              <p className="muted small">No agent found (claude, agy).</p>
            ) : (
              <div className="settings-indent">
                {installed.map((agent) => (
                  <Toggle
                    key={agent}
                    label={AGENT_LABEL[agent]}
                    checked={!settings.usage_hidden.includes(agent)}
                    onChange={(v) => {
                      const usage_hidden = v
                        ? settings.usage_hidden.filter((a) => a !== agent)
                        : [...settings.usage_hidden, agent];
                      change({ usage_hidden });
                      useApp.setState({ usageHidden: usage_hidden });
                    }}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <h3>Updates</h3>
            <Toggle
              label="Check for new versions"
              hint="at startup and every 6 hours, from the GitHub releases"
              checked={settings.check_updates}
              onChange={(v) => change({ check_updates: v })}
            />
            <div className="settings-row">
              <span className="muted small">{checked ?? ""}</span>
              <button disabled={checking} onClick={checkNow}>
                {checking ? "Checking…" : "Check now"}
              </button>
            </div>
          </section>

          <section>
            <h3>agy status</h3>
            <p className="muted small">
              Without a hook, agy's status is guessed from its output. The hook reports turns precisely and lets
              AgentsHub resume agy conversations. agy only reads hooks from a global file, so this adds an
              <code> agentshub </code> entry to <code>{agy?.path ?? "~/.gemini/config/hooks.json"}</code> (your
              other hooks are kept, and the file is backed up first). It does nothing in agy sessions not started by
              AgentsHub.
            </p>
            {agy && (
              <div className="settings-row">
                <span>{agy.installed ? "Hook installed" : "Hook not installed"}</span>
                <button disabled={busy} onClick={() => toggleAgy(!agy.installed)}>
                  {agy.installed ? "Remove hook" : "Install hook"}
                </button>
              </div>
            )}
          </section>
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <button className="primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  );
}
