// Pastre was AgentsHub before 0.2: settings saved under the old prefix (this
// computer's, a phone's pairing token) move over once, before anything reads them.
// Imported first by main.tsx.
const OLD = "agentshub.";
const NEW = "pastre.";

try {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(OLD)) continue;
    const renamed = NEW + key.slice(OLD.length);
    const value = localStorage.getItem(key);
    if (localStorage.getItem(renamed) === null && value !== null) localStorage.setItem(renamed, value);
    localStorage.removeItem(key);
  }
} catch {
  // No storage (private mode): nothing to move.
}
