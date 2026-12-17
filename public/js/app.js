// CineCouple · ponto de entrada do front-end (v2)
import { api, onUnauthorized } from './api.js';
import { POLL_MS, posterUrl } from './config.js';
import {
  loadSession, saveSession, clearSession, consumeAccessLink,
  buildAccessLink, buildInviteLink, readInviteCode,
} from './session.js';
import {
  moodStrip, moodOptions, nextSession, sessionBanner, posterGrid, sectionHead,
  passportStats, invitePanel, emptyState, skeleton,
} from './render.js';
import { initRecommend } from './recommend.js';
import { initReview } from './review.js';
import { initRoulette } from './roulette.js';
import { initDetail, sessionIcs } from './detail.js';
import { initNotifications } from './notifications.js';
import { hydrateIcons } from './icons.js';
import { $, $$, esc, copyText, toast, openDialog, plural } from './utils.js';

/* ------------------------------------------------------------------ */
/* Estado                                                              */
/* ------------------------------------------------------------------ */
const state = {
  session: null,
  me: null,          // { id, slot, name, last_seen_event_id }
  partner: null,
  members: [],
  movies: [],
  events: [],        // novidades da outra pessoa (mais recentes primeiro)
  push: null,        // { public_key }
  newIds: new Set(), // indicações que chegaram desde a última olhada no sininho
  tab: 'forYou',
  loaded: false,
  signature: '',
  newestEventId: 0,
};
const getState = () => state;

const lists = {
  forYou: () => state.movies.filter((m) => m.to_member_id === state.me.id && m.status === 'to_watch'),
  mine: () => state.movies.filter((m) => m.from_member_id === state.me.id && m.status === 'to_watch'),
  passport: () =>
    state.movies
      .filter((m) => m.status === 'watched')
      .sort((a, b) => new Date(b.watched_at) - new Date(a.watched_at)),
};

function computeNewIds() {
  const seen = state.me?.last_seen_event_id ?? 0;
  state.newIds = new Set(state.events.filter((e) => e.type === 'recommend' && e.id > seen).map((e) => e.movie_id));
}

/* ------------------------------------------------------------------ */
/* Telas                                                               */
/* ------------------------------------------------------------------ */
const views = { welcome: $('#view-welcome'), room: $('#view-room') };

function showView(name) {
  views.welcome.hidden = name !== 'welcome';
  views.room.hidden = name !== 'room';
  if (name === 'welcome') loadPosterWall();
}

let wallLoaded = false;
async function loadPosterWall() {
  if (wallLoaded) return;
  wallLoaded = true;
  try {
    const { posters } = await api.trending();
    if (!posters.length) return;
    const wall = $('#poster-wall');
    const tiles = Array.from({ length: 40 }, (_, i) => posters[i % posters.length]);
    wall.innerHTML = tiles.map((p) => `<img src="${esc(posterUrl(p, 'w185'))}" alt="" loading="lazy" decoding="async">`).join('');
    requestAnimationFrame(() => wall.classList.add('is-ready'));
  } catch {
    /* sem pôsteres: fica só o fundo escuro */
  }
}

function render() {
  if (!state.me?.id) return;
  $('#room-code').textContent = state.session.code;
  $('#mood-slot').innerHTML = moodStrip(state);
  $('#session-slot').innerHTML = state.partner ? sessionBanner(nextSession(state), state) : '';

  const counts = { forYou: lists.forYou().length, mine: lists.mine().length, passport: lists.passport().length };
  $$('[role="tab"]').forEach((tab) => {
    const selected = tab.dataset.tab === state.tab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.querySelector('.tab-count').textContent = counts[tab.dataset.tab] || '';
  });
  notifications.updateBadge();

  const panel = $('#panel');
  panel.setAttribute('aria-labelledby', `tab-${state.tab}`);
  if (!state.loaded) {
    panel.innerHTML = skeleton();
    return;
  }
  if (!state.partner && state.tab !== 'passport') {
    panel.innerHTML = invitePanel(state.session.code);
    return;
  }

  const items = lists[state.tab]();
  const partner = state.partner?.name ?? 'sua dupla';
  if (state.tab === 'passport') {
    panel.innerHTML = items.length
      ? `${passportStats(items, state)}${sectionHead('Memórias da dupla', `${plural(items.length, 'título', 'títulos')}, do mais recente ao mais antigo`)}${posterGrid(items, state, 'passport')}`
      : emptyState('passport', state);
    return;
  }
  if (!items.length) {
    panel.innerHTML = emptyState(state.tab, state);
    return;
  }
  const head = state.tab === 'forYou'
    ? sectionHead(`Escolhidos por ${partner}`, `${plural(items.length, 'título esperando', 'títulos esperando')} você`)
    : sectionHead(`Para ${partner}`, `${plural(items.length, 'indicação', 'indicações')} na fila de ${partner}`);
  panel.innerHTML = head + posterGrid(items, state, state.tab);
}

/* ------------------------------------------------------------------ */
/* Dados                                                               */
/* ------------------------------------------------------------------ */
async function refresh({ quiet = false } = {}) {
  try {
    const data = await api.roomState();
    if (!state.session) return; // saiu da sala enquanto a resposta chegava
    const signature = JSON.stringify([data.members, data.movies, data.events, data.me.last_seen_event_id]);
    const firstLoad = !state.loaded;
    const previousNewest = state.newestEventId;

    Object.assign(state, {
      me: data.me,
      members: data.members,
      partner: data.members.find((m) => m.id !== data.me.id) ?? null,
      movies: data.movies,
      events: data.events,
      push: data.push,
      loaded: true,
      newestEventId: data.events[0]?.id ?? 0,
    });
    computeNewIds();

    if (state.session.name !== data.me.name) {
      state.session = { ...state.session, name: data.me.name };
      saveSession(state.session);
    }

    // Novidades que chegaram com o app aberto viram um aviso discreto
    const fresh = firstLoad ? [] : data.events.filter((e) => e.id > previousNewest);
    if (fresh.length && !document.hidden) toast(fresh[0].text);
    if (state.newestEventId && !document.hidden) notifications.markDisplayed(state.newestEventId);

    if (signature !== state.signature || firstLoad) {
      state.signature = signature;
      render();
      detail.update();
      if (notifications.isOpen()) notifications.renderList();
    }
  } catch (err) {
    if (err.status === 401) return;
    if (!quiet) toast(err.message, 'error');
  }
}

let pollTimer = null;
function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    if (!document.hidden) refresh({ quiet: true });
  }, POLL_MS);
}
function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.session && state.loaded) refresh({ quiet: true });
});
window.addEventListener('cinecouple:refresh', () => {
  if (state.session && state.loaded) refresh({ quiet: true });
});

async function enterRoom() {
  state.session = loadSession();
  Object.assign(state, { loaded: false, signature: '', newestEventId: 0, me: { id: null, name: state.session.name } });
  showView('room');
  $('#room-code').textContent = state.session.code;
  $('#panel').innerHTML = skeleton();
  notifications.syncSession();
  await refresh();
  if (!state.loaded) return;
  startPolling();
  if (new URLSearchParams(location.search).has('novidades')) {
    history.replaceState(null, '', location.pathname);
    notifications.open();
  }
}

async function leaveRoom({ forgetDevice = false } = {}) {
  stopPolling();
  if (forgetDevice) await notifications.forgetDevice();
  clearSession();
  Object.assign(state, {
    session: null, me: null, partner: null, members: [], movies: [], events: [],
    loaded: false, signature: '', newestEventId: 0,
  });
  $$('dialog[open]').forEach((d) => d.close());
  showView('welcome');
}

/* ------------------------------------------------------------------ */
/* Boas-vindas: criar / entrar                                         */
/* ------------------------------------------------------------------ */
function initWelcome() {
  const createForm = $('#form-create');
  const joinForm = $('#form-join');
  const errorBox = $('#welcome-error');
  const modeButtons = $$('[data-welcome-mode]');

  function setMode(mode) {
    createForm.hidden = mode !== 'create';
    joinForm.hidden = mode !== 'join';
    modeButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.welcomeMode === mode)));
    errorBox.textContent = '';
  }
  modeButtons.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.welcomeMode)));

  const invite = readInviteCode();
  if (invite) {
    joinForm.elements.code.value = invite;
    setMode('join');
  }
  joinForm.elements.code.addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  async function handle(form, action) {
    const button = form.querySelector('button[type="submit"]');
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Abrindo a sala…';
    errorBox.textContent = '';
    try {
      const data = await action();
      saveSession({ code: data.code, token: data.token, memberId: data.member.id, name: data.member.name });
      if (location.search) history.replaceState(null, '', location.pathname);
      form.reset();
      await enterRoom();
      return data;
    } catch (err) {
      errorBox.textContent = err.message;
      return null;
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  createForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = createForm.elements.name.value.trim();
    if (!name) {
      errorBox.textContent = 'Diga como sua dupla te chama.';
      return;
    }
    const data = await handle(createForm, () => api.createRoom(name));
    if (data) toast(`Sala ${data.code} criada. Mande o convite para sua dupla.`);
  });

  joinForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = joinForm.elements.code.value.trim();
    const name = joinForm.elements.name.value.trim();
    if (code.length !== 6) {
      errorBox.textContent = 'O código tem 6 letras e números.';
      return;
    }
    if (!name) {
      errorBox.textContent = 'Diga como sua dupla te chama.';
      return;
    }
    const data = await handle(joinForm, () => api.joinRoom(code, name));
    if (data) toast(`Você entrou na sala ${data.code}.`);
  });
}

/* ------------------------------------------------------------------ */
/* Módulos                                                             */
/* ------------------------------------------------------------------ */
const notifications = initNotifications({
  getState,
  onOpenMovie: (id) => openMovie(id),
  onSeen: () => {
    computeNewIds();
    render();
  },
});

const review = initReview({
  getState,
  onSaved: async (movie) => {
    state.tab = 'passport';
    await refresh();
    render();
    detail.update();
    toast(`“${movie.title}” entrou no passaporte de vocês.`);
  },
});

const detail = initDetail({ getState, refresh: () => refresh({ quiet: true }), openReview: (movie) => review.open(movie) });

const recommend = initRecommend({
  getState,
  onCreated: async (data) => {
    toast(`Indicação enviada para ${data.to}.`);
    state.tab = 'mine';
    await refresh();
    render();
  },
});

const roulette = initRoulette({
  getState,
  onShow: (movie) => {
    state.tab = movie.to_member_id === state.me.id ? 'forYou' : 'mine';
    render();
    openMovie(movie.id);
  },
});

function openMovie(id) {
  const movie = state.movies.find((m) => m.id === id);
  if (!movie) {
    toast('Esse título não está mais na sala.');
    return;
  }
  detail.open(movie);
}

/* ------------------------------------------------------------------ */
/* Ações da sala (delegação de eventos)                                */
/* ------------------------------------------------------------------ */
function initRoomActions() {
  const moodDialog = $('#dlg-mood');
  const roomDialog = $('#dlg-room');
  const findMovie = (id) => state.movies.find((m) => m.id === id);

  const actions = {
    tab: (el) => {
      state.tab = el.dataset.tab;
      render();
    },
    'open-detail': (el) => openMovie(el.dataset.id),
    'open-recommend': () => {
      if (!state.partner) {
        toast('Sua dupla precisa entrar na sala antes. Mande o convite.');
        state.tab = 'forYou';
        render();
        return;
      }
      recommend.open();
    },
    'open-roulette': () => roulette.open(),
    'open-notifications': () => notifications.open(),
    'session-confirm': async (el) => {
      try {
        await api.confirmSession(el.dataset.id);
        toast('Sessão confirmada. Bom filme!');
        await refresh();
      } catch (err) {
        toast(err.message, 'error');
      }
    },
    'session-ics': (el) => {
      const movie = findMovie(el.dataset.id);
      if (movie) sessionIcs(movie);
    },
    'open-mood': () => {
      const current = state.members.find((m) => m.id === state.me.id)?.mood;
      $('#mood-options').innerHTML = moodOptions(current);
      openDialog(moodDialog);
    },
    'set-mood': async (el) => {
      const mood = el.dataset.mood;
      const member = state.members.find((m) => m.id === state.me.id);
      const previous = member?.mood ?? null;
      if (member) member.mood = mood; // otimista
      moodDialog.close();
      render();
      try {
        await api.setMood(mood);
        await refresh({ quiet: true });
      } catch (err) {
        if (member) member.mood = previous;
        render();
        toast(err.message, 'error');
      }
    },
    'open-room': () => {
      $('#room-dialog-code').innerHTML = [...state.session.code].map((c) => `<span>${c}</span>`).join('');
      $('#room-dialog-partner').textContent = state.partner
        ? `Você e ${state.partner.name} estão nesta sala.`
        : 'Sua dupla ainda não entrou.';
      openDialog(roomDialog);
    },
    'copy-code': async () => {
      if (await copyText(state.session.code)) toast('Código copiado.');
    },
    'copy-invite': async () => {
      const text = `Criei uma sala só nossa no CineCouple 🎬 Entra aqui: ${buildInviteLink(state.session.code)} (código ${state.session.code})`;
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        try {
          await navigator.share({ title: 'CineCouple', text });
          return;
        } catch {
          /* cancelou o compartilhamento: copia */
        }
      }
      if (await copyText(text)) toast('Convite copiado. É só colar na conversa de vocês.');
    },
    'copy-access': async () => {
      if (await copyText(buildAccessLink(state.session))) {
        toast('Link de acesso copiado. Abra no outro aparelho e não mande para mais ninguém.');
      }
    },
    leave: () => {
      const ok = confirm(
        'Sair da sala neste aparelho?\n\nPara voltar depois, copie antes o seu link de acesso. Sem ele, não dá para entrar de novo como você quando a sala já tem duas pessoas.',
      );
      if (!ok) return;
      leaveRoom({ forgetDevice: true });
    },
    'close-dialog': (el) => el.closest('dialog')?.close(),
  };

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = actions[el.dataset.action];
    if (action) action(el);
  });

  // Setas esquerda/direita nas abas
  $('#tabs').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const tabs = $$('[role="tab"]');
    const index = tabs.findIndex((t) => t.dataset.tab === state.tab);
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    state.tab = next.dataset.tab;
    render();
    next.focus();
  });

  // Clique no fundo escuro fecha o modal
  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  // Sombra na barra superior ao rolar
  const topbar = $('#topbar');
  window.addEventListener('scroll', () => topbar.classList.toggle('is-scrolled', window.scrollY > 8), { passive: true });
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
function boot() {
  hydrateIcons();

  const access = consumeAccessLink();
  if (access) saveSession({ ...access, name: '' });

  onUnauthorized(() => {
    if (!state.session) return;
    leaveRoom();
    toast('Não encontramos sua sessão nesta sala. Entre de novo com o código ou com seu link de acesso.', 'error');
  });

  initWelcome();
  initRoomActions();
  notifications.registerWorker();

  state.session = loadSession();
  if (state.session) enterRoom();
  else showView('welcome');
}

boot();
