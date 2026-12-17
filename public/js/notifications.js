// Novidades da dupla: sininho, lista de eventos e notificações push no aparelho.
import { api } from './api.js';
import { loadSession } from './session.js';
import { kvGet, kvSet } from './kv.js';
import { $, toast, openDialog } from './utils.js';
import { icon } from './icons.js';
import { notifItem } from './render.js';

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushCapable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyToBytes(base64url) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64url.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function initNotifications({ getState, onOpenMovie, onSeen }) {
  const dialog = $('#dlg-notifications');
  const list = $('#notif-list');
  const pushBox = $('#notif-push');
  const badge = $('#notif-badge');
  let seenAtOpen = 0;

  const unread = () => {
    const { events, me } = getState();
    return events.filter((e) => e.id > (me?.last_seen_event_id ?? 0)).length;
  };

  function updateBadge() {
    const n = unread();
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? '9+' : String(n);
    $('[data-action="open-notifications"]').setAttribute('aria-label', n ? `Novidades: ${n} não lida${n > 1 ? 's' : ''}` : 'Novidades');
  }

  function renderList() {
    const { events, partner } = getState();
    list.innerHTML = events.length
      ? events.map((e) => notifItem(e, e.id > seenAtOpen)).join('')
      : `<p class="text-sm text-mute px-2 py-6 text-center">Quando ${partner?.name ?? 'sua dupla'} indicar, assistir, marcar sessão ou mudar de humor, aparece aqui.</p>`;
  }

  /* --------------------------- service worker --------------------------- */
  async function registerWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      await navigator.serviceWorker.register('/sw.js');
      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data?.type === 'cinecouple:refresh') window.dispatchEvent(new CustomEvent('cinecouple:refresh'));
        if (event.data?.type === 'cinecouple:open-notifications') open();
      });
    } catch {
      /* sem service worker: só as novidades dentro do app */
    }
  }

  async function subscription() {
    if (!pushCapable()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }

  async function renderPushBox() {
    const { push, partner } = getState();
    const who = partner?.name ?? 'sua dupla';
    if (!push?.public_key) {
      pushBox.innerHTML = '';
      return;
    }
    if (!pushCapable()) {
      pushBox.innerHTML = isIOS && !isStandalone()
        ? `<div class="push-box mb-3"><p>${icon('information-circle', 'icon-sm inline -mt-0.5 mr-1')}No iPhone, os avisos funcionam com o CineCouple na Tela de Início: toque em <strong>Compartilhar</strong>, depois em <strong>Adicionar à Tela de Início</strong>, abra por lá e ative aqui.</p></div>`
        : `<div class="push-box mb-3"><p>Este navegador não recebe notificações. As novidades continuam aparecendo aqui.</p></div>`;
      return;
    }
    if (Notification.permission === 'denied') {
      pushBox.innerHTML = `<div class="push-box mb-3"><p>${icon('bell-slash', 'icon-sm inline -mt-0.5 mr-1')}As notificações estão bloqueadas para este site. Libere nas configurações do navegador e volte aqui.</p></div>`;
      return;
    }
    const sub = await subscription();
    pushBox.innerHTML = sub
      ? `<div class="push-box mb-3 flex items-center justify-between gap-3">
           <p>${icon('bell', 'icon-sm inline -mt-0.5 mr-1 text-amber')}Avisos ligados neste aparelho.</p>
           <button type="button" class="btn btn-ghost btn-sm" data-push="off">Desligar</button>
         </div>`
      : `<div class="push-box mb-3">
           <p>Receba um aviso no celular quando ${who} indicar algo, marcar uma sessão ou te cutucar.</p>
           <button type="button" class="btn btn-primary btn-sm mt-3" data-push="on">${icon('bell', 'icon-sm')}Ativar notificações</button>
         </div>`;
  }

  async function enablePush() {
    const { push } = getState();
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('Sem permissão, não dá para avisar você. Dá para ativar depois por aqui.', 'error');
      return renderPushBox();
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(push.public_key) });
      await api.subscribePush(sub.toJSON());
      await syncSession();
      toast('Notificações ativadas neste aparelho.');
    } catch (err) {
      toast(err.message || 'Não consegui ativar as notificações agora.', 'error');
    }
    renderPushBox();
  }

  async function disablePush() {
    const sub = await subscription();
    if (sub) {
      await api.unsubscribePush(sub.endpoint).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    toast('Notificações desligadas neste aparelho.');
    renderPushBox();
  }

  pushBox.addEventListener('click', (event) => {
    const action = event.target.closest('[data-push]')?.dataset.push;
    if (action === 'on') enablePush();
    if (action === 'off') disablePush();
  });

  list.addEventListener('click', (event) => {
    const id = event.target.closest('[data-action="notif-open"]')?.dataset.id;
    if (!id) return;
    event.stopPropagation();
    dialog.close();
    onOpenMovie(id);
  });

  /* ------------------------------- painel ------------------------------- */
  async function open() {
    const state = getState();
    seenAtOpen = state.me?.last_seen_event_id ?? 0;
    renderList();
    renderPushBox();
    if (!dialog.open) openDialog(dialog);

    const newest = state.events[0]?.id ?? 0;
    if (newest > seenAtOpen) {
      state.me.last_seen_event_id = newest;
      updateBadge();
      onSeen?.();
      api.markSeen(newest).catch(() => {});
    }
  }

  /** O service worker lê a sessão daqui para buscar o texto do aviso. */
  async function syncSession() {
    const s = loadSession();
    await kvSet('session', s ? { code: s.code, token: s.token } : null);
  }

  /** Evita que o push repita o que a pessoa já viu com o app aberto. */
  async function markDisplayed(eventId) {
    const previous = (await kvGet('lastNotified')) || 0;
    if (eventId > previous) await kvSet('lastNotified', eventId);
  }

  async function forgetDevice() {
    const sub = await subscription().catch(() => null);
    if (sub) {
      await api.unsubscribePush(sub.endpoint).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    await kvSet('session', null);
  }

  return { open, updateBadge, registerWorker, syncSession, markDisplayed, forgetDevice, isOpen: () => dialog.open, renderList };
}
