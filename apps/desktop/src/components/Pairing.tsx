import { useState } from "react";
import { guessDeviceName, pairDevice } from "../web/remote";

/** The code from a pairing link (`…/#pair=ABCD-EFGH`), if the page was opened from one. */
function codeFromLink(): string {
  const match = /(?:^|[#&])pair=([A-Za-z0-9-]+)/.exec(location.hash);
  return match ? match[1].toUpperCase() : "";
}

/** In a browser not yet paired with this computer's AgentsHub. */
export function Pairing({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState(codeFromLink);
  const [name, setName] = useState(guessDeviceName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await pairDevice(code.trim(), name.trim());
      history.replaceState(null, "", location.pathname); // the code is spent
      onPaired();
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    }
    setBusy(false);
  };

  return (
    <div className="pairing">
      <form
        className="pairing-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h1>Pair this device</h1>
        <p className="muted">
          On the computer running AgentsHub, open Settings → Remote access and choose “Pair a device” (or run{" "}
          <code>ahub remote pair</code>), then type the code it shows.
        </p>
        <label className="field">
          <span>Pairing code</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABCD-EFGH"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            spellCheck={false}
            autoFocus={!code}
            className="pairing-code"
          />
        </label>
        <label className="field">
          <span>Name of this device</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="primary" type="submit" disabled={busy || code.replace(/[^A-Za-z0-9]/g, "").length < 8}>
          {busy ? "Pairing…" : "Pair"}
        </button>
        <p className="muted small">
          This device then reaches your sessions until you revoke it in AgentsHub on the computer.
        </p>
      </form>
    </div>
  );
}
