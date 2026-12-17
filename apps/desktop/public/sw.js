// Pastre's service worker, for remote access: makes the page installable and
// shows the notifications the daemon pushes (crates/daemon/src/push.rs).
// No offline cache: without the computer there is nothing to show.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    (async () => {
      // Already looking at Pastre: the page shows it. Except a test, which
      // is asked for from the page, and on iOS, where a push without a
      // notification counts against the app (too many, and Safari unsubscribes it).
      const ios = /iPhone|iPad|iPod/.test(self.navigator.userAgent);
      if (message.kind !== "test" && !ios) {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (windows.some((w) => w.visibilityState === "visible" && w.focused)) return;
      }
      await self.registration.showNotification(message.title, {
        body: message.body,
        tag: message.session || message.kind, // one per session: the latest replaces the last
        renotify: true,
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        data: { session: message.session, update: message.kind === "update" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const session = event.notification.data && event.notification.data.session;
  const update = event.notification.data && event.notification.data.update;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows[0];
      if (open) {
        await open.focus();
        if (session) open.postMessage({ openSession: session });
        if (update) open.postMessage({ openUpdate: true });
        return;
      }
      await self.clients.openWindow(session ? `/#session=${session}` : update ? "/#update" : "/");
    })(),
  );
});
