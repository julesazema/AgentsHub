import { Bell, Download, Globe, Package, Smartphone, Sparkles, SquareTerminal, Tag, Wrench, type LucideIcon } from "lucide-react";
import { openUrl } from "../daemon";
import { IS_DESKTOP } from "../platform";
import type { Release, UpdateState } from "../protocol";
import { featureIcons, parseNotes, type FeatureIcon, type ParsedNotes } from "../releaseNotes";
import { useApp } from "../store";
import { installUpdate } from "../updates";
import { inline } from "./Markdown";
import { useBackLayer } from "./MobileFiles";
import { Modal } from "./Modal";

const ICONS: Record<FeatureIcon, LucideIcon> = {
  phone: Smartphone,
  download: Download,
  bell: Bell,
  terminal: SquareTerminal,
  wrench: Wrench,
  globe: Globe,
  tag: Tag,
  package: Package,
  sparkles: Sparkles,
};

interface View {
  update: UpdateState;
  release: Release;
  notes: ParsedNotes;
  /** After the update ("What's new"), else before it (install or later). */
  installed: boolean;
  close: () => void;
}

/**
 * A new version, before installing it, or once installed (what's new): its
 * headline in a banner, its features as cards, then the rest of the notes
 * (releaseNotes.ts). On the phone, a sheet over the whole screen (`sheet`).
 */
export function UpdateDialog({ sheet = false }: { sheet?: boolean }) {
  const mode = useApp((s) => s.updateDialog);
  const update = useApp((s) => s.update);
  if (!mode || !update) return null;
  const close = () => useApp.setState({ updateDialog: null });
  const installed = mode === "whats-new";
  const release = installed ? update.last_installed : update.available;
  if (!release) {
    if (installed) return null;
    return (
      <Modal title="Pastre is up to date" onClose={close}>
        <p className="muted">You have the latest version, {update.current}.</p>
        <div className="modal-actions">
          <button className="primary" onClick={close}>
            OK
          </button>
        </div>
      </Modal>
    );
  }
  const view: View = { update, release, notes: parseNotes(release.notes), installed, close };
  return sheet ? <UpdateSheet {...view} /> : <UpdateModal {...view} />;
}

function UpdateModal({ update, release, notes, installed, close }: View) {
  const icons = featureIcons(notes.features);
  const date = releaseDate(release);
  const headline = notes.headline ?? (installed ? `What's new in Pastre ${release.version}` : `Pastre ${release.version} is ready`);
  return (
    <Modal title={`Pastre ${release.version}`} onClose={close} className="update-dialog" bare>
      <header className="update-banner">
        <PastreMark tile="var(--accent-fg)" crook="var(--accent)" size={64} />
        <div className="update-banner-text">
          <span className="update-kicker">
            {installed ? "Updated to " : ""}Pastre {release.version}
            {date && ` · ${date}`}
          </span>
          <h2 className={headline.length > 48 ? "long" : undefined}>{headline}</h2>
          {notes.intro && <p>{inline(notes.intro)}</p>}
        </div>
      </header>
      <div className="update-body">
        {notes.features.length > 0 && (
          <div className={`update-cards${notes.features.length === 1 ? " single" : ""}`}>
            {notes.features.map((feature, i) => {
              const Icon = ICONS[icons[i]];
              return (
                <div key={i} className="update-card">
                  <Icon size={18} aria-hidden="true" />
                  <strong>{feature.title}</strong>
                  {feature.text && <span>{inline(feature.text, `f${i}`)}</span>}
                </div>
              );
            })}
          </div>
        )}
        <Rest notes={notes} />
      </div>
      <footer className="update-foot">
        {installed ? (
          <>
            <AllNotes release={release} />
            <button className="primary" onClick={close}>
              Continue
            </button>
          </>
        ) : (
          <>
            <Status update={update} />
            <button onClick={close}>Later</button>
            <InstallButton update={update} />
          </>
        )}
      </footer>
    </Modal>
  );
}

function UpdateSheet({ update, release, notes, installed, close: onClose }: View) {
  const close = useBackLayer("update", onClose);
  const icons = featureIcons(notes.features);
  const lead = [notes.headline && `${notes.headline}.`, notes.intro].filter(Boolean).join(" ");
  return (
    <div className="m-sheet-backdrop update-sheet-backdrop" onClick={close}>
      <div
        className="update-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Pastre ${release.version}`}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="update-sheet-grip" aria-hidden="true" />
        <div className="update-sheet-scroll">
          <div className="update-sheet-head">
            <PastreMark tile="var(--accent)" crook="var(--accent-fg)" size={64} />
            <span className="update-kicker">{installed ? `Updated to ${release.version}` : "New version"}</span>
            <h2>{installed ? "What's new in Pastre" : `Pastre ${release.version}`}</h2>
            {lead && <p>{inline(lead)}</p>}
          </div>
          {notes.features.length > 0 && (
            <div className="update-rows">
              {notes.features.map((feature, i) => {
                const Icon = ICONS[icons[i]];
                return (
                  <div key={i} className="update-row">
                    <span className="update-row-icon">
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <span className="update-row-text">
                      <strong>{feature.title}</strong>
                      {feature.text && <span>{inline(feature.text, `f${i}`)}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <Rest notes={notes} />
          <AllNotes release={release} />
        </div>
        <div className="update-sheet-actions">
          {installed ? (
            <button className="primary" onClick={close}>
              Continue
            </button>
          ) : (
            <>
              <Status update={update} />
              <InstallButton update={update} />
              <button onClick={close}>Later</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Bullets without a title, then the sections (Fixed…). */
function Rest({ notes }: { notes: ParsedNotes }) {
  return (
    <>
      {notes.also.length > 0 && (
        <div className="update-section">
          {(notes.features.length > 0 || notes.headline) && <h3>Also</h3>}
          <ul>
            {notes.also.map((item, i) => (
              <li key={i}>{inline(item, `a${i}`)}</li>
            ))}
          </ul>
        </div>
      )}
      {notes.sections.map((section, s) => (
        <div key={s} className="update-section">
          <h3>{section.title}</h3>
          <ul>
            {section.items.map((item, i) => (
              <li key={i}>{inline(item, `s${s}-${i}`)}</li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function AllNotes({ release }: { release: Release }) {
  const url = `https://github.com/julesazema/pastre/releases/tag/v${release.version}`;
  return (
    <a className="update-all" href={url} onClick={(e) => (e.preventDefault(), void openUrl(url))}>
      All release notes
    </a>
  );
}

function InstallButton({ update }: { update: UpdateState }) {
  const phase = update.phase.phase;
  const busy = phase === "installing" || phase === "installed";
  return (
    <button className="primary" disabled={busy || update.kind === "dev" || !update.kind} onClick={installUpdate}>
      {phase === "failed" ? "Try again" : busy ? "Installing…" : "Install and restart"}
    </button>
  );
}

function Status({ update }: { update: UpdateState }) {
  const phase = update.phase;
  if (phase.phase === "downloading") {
    return (
      <span className="update-status">
        Downloading… {phase.percent}%
        <span className="update-progress">
          <span style={{ width: `${phase.percent}%` }} />
        </span>
      </span>
    );
  }
  return <span className={`update-status${phase.phase === "failed" ? " error" : ""}`}>{statusText(update)}</span>;
}

function statusText(update: UpdateState): string {
  const phase = update.phase;
  if (phase.phase === "installing") return "Installing…";
  if (phase.phase === "installed") return "Installed: Pastre restarts.";
  if (phase.phase === "failed") return `The update failed: ${phase.message}`;
  if (!update.kind) return "Open Pastre on the computer once, so it knows how it is installed.";
  if (update.kind === "dev") return "A development build: it is not updated.";
  const where = IS_DESKTOP ? "" : ", on the computer";
  return `You have ${update.current}${where} · sessions resume after the restart`;
}

function releaseDate(release: Release): string | null {
  if (!release.date) return null;
  const date = new Date(release.date);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** The app's icon: the crook on its tile. */
function PastreMark({ tile, crook, size }: { tile: string; crook: string; size: number }) {
  return (
    <svg className="update-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <rect x="24" y="24" width="464" height="464" rx="104" fill={tile} />
      <path
        d="M196 395 V181 A64 64 0 0 1 324 181 V241"
        transform="translate(256 256) scale(0.92) translate(-256 -256)"
        fill="none"
        stroke={crook}
        strokeWidth="42"
        strokeLinecap="round"
      />
    </svg>
  );
}
