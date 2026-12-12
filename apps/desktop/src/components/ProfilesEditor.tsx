import { useState } from "react";
import { formatEnv, joinArgs, parseEnv, splitArgs } from "../args";
import { saveProfiles } from "../daemon";
import { AGENT_LABEL, type AgentKind, type Profile } from "../protocol";
import { useApp } from "../store";
import { Modal } from "./Modal";

const AGENTS: AgentKind[] = ["claude", "agy", "custom"];

/** Editable text form of a profile, so typing isn't reformatted on every keystroke. */
interface Draft {
  key: number;
  name: string;
  agent: AgentKind;
  model: string;
  args: string;
  command: string;
  env: string;
}

let nextKey = 1;

function toDraft(p: Profile): Draft {
  return {
    key: nextKey++,
    name: p.name,
    agent: p.agent,
    model: p.model ?? "",
    args: joinArgs(p.args ?? []),
    command: joinArgs(p.command ?? []),
    env: formatEnv(p.env),
  };
}

function toProfile(d: Draft): Profile {
  let env: Record<string, string>;
  try {
    env = parseEnv(d.env);
  } catch (e) {
    throw new Error(`${d.name || "Unnamed profile"}: ${(e as Error).message}`);
  }
  return {
    name: d.name.trim(),
    agent: d.agent,
    model: d.agent === "custom" ? null : d.model.trim() || null,
    args: splitArgs(d.args),
    command: d.agent === "custom" ? splitArgs(d.command) : [],
    env,
  };
}

export function ProfilesEditor() {
  const stored = useApp((s) => s.profiles);
  const [drafts, setDrafts] = useState<Draft[]>(() => stored.map(toDraft));
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => useApp.setState({ profilesOpen: false });
  const current = drafts[selected];
  const update = (patch: Partial<Draft>) =>
    setDrafts((ds) => ds.map((d, i) => (i === selected ? { ...d, ...patch } : d)));

  const add = (base?: Draft) => {
    const fresh: Draft = base
      ? { ...base, key: nextKey++, name: `${base.name} copy` }
      : { key: nextKey++, name: "New profile", agent: "claude", model: "", args: "", command: "", env: "" };
    setDrafts((ds) => [...ds, fresh]);
    setSelected(drafts.length);
  };

  const remove = () => {
    if (drafts.length <= 1) return;
    setDrafts((ds) => ds.filter((_, i) => i !== selected));
    setSelected((i) => Math.max(0, i - 1));
  };

  const move = (delta: number) => {
    const to = selected + delta;
    if (to < 0 || to >= drafts.length) return;
    setDrafts((ds) => {
      const next = [...ds];
      [next[selected], next[to]] = [next[to], next[selected]];
      return next;
    });
    setSelected(to);
  };

  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      const profiles = await saveProfiles(drafts.map(toProfile));
      useApp.setState({ profiles, profilesError: null, profilesOpen: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal title="Launch profiles" onClose={close} wide>
      <div className="profiles-editor">
        <div className="profiles-list">
          <ul>
            {drafts.map((d, i) => (
              <li key={d.key} className={i === selected ? "selected" : ""} onClick={() => setSelected(i)}>
                <span className={`agent-badge ${d.agent}`}>{AGENT_LABEL[d.agent]}</span>
                <span className="profile-name">{d.name || "Unnamed"}</span>
              </li>
            ))}
          </ul>
          <div className="profiles-list-actions">
            <button type="button" onClick={() => add()} title="Add a profile">
              Add
            </button>
            <button type="button" onClick={() => current && add(current)} title="Duplicate this profile">
              Duplicate
            </button>
            <button type="button" onClick={() => move(-1)} title="Move up" aria-label="Move up">
              ↑
            </button>
            <button type="button" onClick={() => move(1)} title="Move down" aria-label="Move down">
              ↓
            </button>
          </div>
        </div>

        {current && (
          <div className="profile-form">
            <label className="field">
              <span>Name</span>
              <input value={current.name} onChange={(e) => update({ name: e.target.value })} />
            </label>

            <div className="segmented" role="radiogroup" aria-label="Agent">
              {AGENTS.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="radio"
                  aria-checked={current.agent === a}
                  className={current.agent === a ? "selected" : ""}
                  onClick={() => update({ agent: a })}
                >
                  {AGENT_LABEL[a]}
                </button>
              ))}
            </div>

            {current.agent === "custom" ? (
              <label className="field">
                <span>Command (empty: your shell)</span>
                <input
                  value={current.command}
                  onChange={(e) => update({ command: e.target.value })}
                  spellCheck={false}
                  placeholder="htop"
                />
              </label>
            ) : (
              <label className="field">
                <span>Model (optional, passed as --model)</span>
                <input
                  value={current.model}
                  onChange={(e) => update({ model: e.target.value })}
                  spellCheck={false}
                  placeholder={current.agent === "claude" ? "opus, sonnet, haiku…" : "see `agy models`"}
                />
              </label>
            )}

            <label className="field">
              <span>Arguments</span>
              <input
                value={current.args}
                onChange={(e) => update({ args: e.target.value })}
                spellCheck={false}
                placeholder={current.agent === "claude" ? "--permission-mode plan" : current.agent === "agy" ? "--mode plan" : ""}
              />
            </label>

            <label className="field">
              <span>Environment (one KEY=value per line)</span>
              <textarea
                value={current.env}
                onChange={(e) => update({ env: e.target.value })}
                spellCheck={false}
                rows={4}
                placeholder="MY_VAR=value"
              />
            </label>

            <button type="button" className="danger-link" onClick={remove} disabled={drafts.length <= 1}>
              Delete this profile
            </button>
          </div>
        )}
      </div>

      {error && <div className="form-error">{error}</div>}
      <p className="muted small">Saved in ~/.config/agentshub/profiles.toml, also used by `ahub new -p NAME`.</p>
      <div className="modal-actions">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={save} disabled={busy}>
          Save profiles
        </button>
      </div>
    </Modal>
  );
}
