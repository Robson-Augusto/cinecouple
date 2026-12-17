/* CineCouple · service worker
 * Recebe o push (sem conteúdo), busca a novidade em /api/events com a sessão
 * guardada no IndexedDB e mostra a notificação. Não faz cache offline.
 */
const DB_NAME = 'cinecouple';
const STORE = 'kv';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kv(mode, run) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}
const kvGet = (key) => kv('readonly', (s) => s.get(key));
const kvSet = (key, value) => kv('readwrite', (s) => s.put(value, key));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => event.waitUntil(handlePush()));

async function handlePush() {
  // App aberto e em primeiro plano: só pede para atualizar a tela
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const active = windows.find((c) => c.visibilityState === 'visible' && c.focused);
  if (active) {
    active.postMessage({ type: 'cinecouple:refresh' });
    return;
  }

  let body = 'Tem novidade na sala de vocês 🎟️';
  let tag = 'cinecouple';
  try {
    const session = await kvGet('session');
    const after = (await kvGet('lastNotified')) || 0;
    if (session?.code && session?.token) {
      const res = await fetch(`/api/events?after=${after}`, {
        headers: { 'X-Room-Code': session.code, 'X-Member-Token': session.token },
      });
      if (res.ok) {
        const { events } = await res.json();
        if (events.length) {
          const latest = events[0];
          body = events.length > 1 ? `${latest.text} (e mais ${events.length - 1})` : latest.text;
          tag = `cinecouple-${latest.id}`;
          await kvSet('lastNotified', latest.id);
        }
      }
    }
  } catch {
    /* mostra o texto genérico */
  }

  await self.registration.showNotification('CineCouple', {
    body,
    tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: '/' },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((c) => new URL(c.url).origin === self.location.origin);
    if (existing) {
      existing.postMessage({ type: 'cinecouple:open-notifications' });
      return existing.focus();
    }
    return self.clients.openWindow('/?novidades=1');
  })());
});
