import { Check } from "lucide-react";
import type { ReactNode } from "react";

/** A setting on or off: a row of a card, the box drawn in the theme's colors. */
export function CheckRow({
  label,
  hint,
  checked,
  disabled,
  nested,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  nested?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={`settings-item check-item${nested ? " nested" : ""}${disabled ? " disabled" : ""}`}>
      <span className="checkbox">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <Check size={11} strokeWidth={3.5} />
      </span>
      <ItemText label={label} hint={hint} />
    </label>
  );
}

export function ItemText({ label, hint }: { label: ReactNode; hint?: ReactNode }) {
  return (
    <span className="settings-item-text">
      <span>{label}</span>
      {hint && <span className="settings-item-hint">{hint}</span>}
    </span>
  );
}

/** A titled group of rows in a card, with an optional note under it. */
export function Group({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-group">
      {title && <div className="settings-group-title">{title}</div>}
      <div className="settings-card">{children}</div>
      {note && <p className="settings-note">{note}</p>}
    </div>
  );
}
