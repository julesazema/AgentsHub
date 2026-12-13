import { Check } from "lucide-react";
import { SELECTION_STYLES, TAB_STYLES, useApp } from "../store";
import { THEMES, type Theme } from "../themes";

/** A small drawing of the app in a theme's colors. */
function Swatch({ theme }: { theme: Theme }) {
  const u = theme.ui;
  const t = theme.terminal;
  return (
    <div className="swatch" style={{ background: u.bg, borderColor: u.border }}>
      <div className="swatch-side" style={{ background: u.panel, borderColor: u.border }}>
        <i style={{ background: u.accent }} />
        <i style={{ background: u.muted, opacity: 0.5 }} />
        <i style={{ background: u.muted, opacity: 0.5 }} />
      </div>
      <div className="swatch-main">
        <div className="swatch-tabs" style={{ background: u.panel, borderColor: u.border }}>
          <b style={{ background: u.bg, boxShadow: `inset 0 2px 0 ${u.accent}` }} />
          <b />
        </div>
        <div className="swatch-term">
          <i style={{ background: t.green, width: "40%" }} />
          <i style={{ background: t.foreground, width: "70%", opacity: 0.7 }} />
          <i style={{ background: t.blue, width: "55%" }} />
          <span>
            <em style={{ background: u.working }} />
            <em style={{ background: u.waiting }} />
            <em style={{ background: u.idle }} />
            <em style={{ background: u.danger }} />
          </span>
        </div>
      </div>
    </div>
  );
}

export function ThemePicker() {
  const current = useApp((s) => s.theme);
  return (
    <div className="theme-grid">
      {THEMES.map((t) => (
        <button
          key={t.id}
          className={`theme-option${t.id === current ? " selected" : ""}`}
          onClick={() => useApp.setState({ theme: t.id })}
          title={t.description}
        >
          <Swatch theme={t} />
          <span className="theme-name">
            {t.id === current && <Check size={12} />} {t.name}
          </span>
          <span className="muted small">{t.description}</span>
        </button>
      ))}
    </div>
  );
}

export function TabStylePicker() {
  const current = useApp((s) => s.tabStyle);
  return (
    <div className="tab-style-grid">
      {TAB_STYLES.map((t) => (
        <button
          key={t.id}
          className={`tab-style-option${t.id === current ? " selected" : ""}`}
          onClick={() => useApp.setState({ tabStyle: t.id })}
        >
          <span className="theme-name">
            {t.id === current && <Check size={12} />} {t.name}
          </span>
          <span className="muted small">{t.description}</span>
        </button>
      ))}
    </div>
  );
}

/** How the sidebar marks the session in view (on trial). */
export function SelectionStylePicker() {
  const current = useApp((s) => s.selectionStyle);
  return (
    <div className="tab-style-grid three">
      {SELECTION_STYLES.map((t) => (
        <button
          key={t.id}
          className={`tab-style-option${t.id === current ? " selected" : ""}`}
          onClick={() => useApp.setState({ selectionStyle: t.id })}
        >
          <span className="theme-name">
            {t.id === current && <Check size={12} />} {t.name}
          </span>
          <span className="muted small">{t.description}</span>
        </button>
      ))}
    </div>
  );
}
