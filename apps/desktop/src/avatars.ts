// GitHub users' pictures for the GitHub view. The daemon downloads each once and
// keeps it on disk; here they are kept for the app's life, asked for in batches.

import { useEffect, useSyncExternalStore } from "react";
import { githubAvatars } from "./daemon";

/** `data:` URLs by login; null when it could not be read (the initial shows). */
const images = new Map<string, string | null>();
const asked = new Set<string>();
const queue = new Map<string, string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Asks for the pictures of these people (login → address), once each. */
export function wantAvatars(avatars: Record<string, string> | undefined) {
  if (!avatars) return;
  for (const [login, url] of Object.entries(avatars)) {
    if (images.has(login) || asked.has(login)) continue;
    asked.add(login);
    queue.set(login, url);
  }
  if (queue.size > 0 && !timer) timer = setTimeout(flush, 30);
}

function flush() {
  timer = null;
  const batch = [...queue].map(([login, url]) => ({ login, url }));
  queue.clear();
  githubAvatars(batch)
    .then((got) => {
      for (const { login } of batch) images.set(login, got[login] ?? null);
    })
    // The daemon could not be asked: another page may try again.
    .catch(() => batch.forEach(({ login }) => asked.delete(login)))
    .finally(() => listeners.forEach((l) => l()));
}

/** The picture of `login` once read (`url`: its address, when known). */
export function useAvatar(login: string, url: string | undefined): string | undefined {
  useEffect(() => {
    if (url) wantAvatars({ [login]: url });
  }, [login, url]);
  return useSyncExternalStore(subscribe, () => images.get(login) ?? undefined);
}
