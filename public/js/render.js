// Templates de HTML da sala. Todo texto dinâmico passa por esc().
import { MOODS, VIBES, MOOD_TO_VIBES, EVENT_ICONS, posterUrl, byKey } from './config.js';
import { esc, initial, formatSession, formatSessionShort, timeAgo, plural } from './utils.js';
import { icon } from './icons.js';

export const typeLabel = (type) => (type === 'tv' ? 'Série' : 'Filme');
export const nameOf = (state, memberId) =>
  memberId === state.me?.id ? 'Você' : state.partner?.name ?? 'Sua dupla';

export function posterImg(movie, size = 'w342', className = '') {
  const url = posterUrl(movie.poster_path, size);
  return url
    ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" class="${className}">`
    : `<span class="poster-fallback ${className}">${icon(movie.media_type === 'tv' ? 'tv' : 'film')}</span>`;
}

export function avatar(name, variant = '') {
  return `<span class="avatar ${variant}" aria-hidden="true">${esc(initial(name))}</span>`;
}

export const average = (reviews) =>
  reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
export const decimal = (n) => n.toFixed(1).replace('.', ',');

/* ------------------------------------------------------------------ */
/* Humor da dupla                                                       */
/* ------------------------------------------------------------------ */
export function moodSync(me, partner) {
  if (!partner) return 'Sua dupla ainda não entrou na sala.';
  if (!me.mood || !partner.mood) return 'Escolham o humor de hoje para a roleta acertar o sorteio.';
  if (me.mood === partner.mood) return `Mesmo clima hoje: ${byKey(MOODS, me.mood).label.toLowerCase()}.`;
  const shared = MOOD_TO_VIBES[me.mood].filter((v) => MOOD_TO_VIBES[partner.mood].includes(v));
  if (shared.length) return `Os climas se encontram em “${byKey(VIBES, shared[0]).label.toLowerCase()}”.`;
  return 'Climas diferentes hoje. A roleta pode decidir por vocês.';
}

export function moodStrip(state) {
  const me = state.members.find((m) => m.id === state.me.id) ?? state.me;
  const myMood = byKey(MOODS, me.mood);
  const partner = state.partner;
  const theirMood = byKey(MOODS, partner?.mood);

  return `
    <button type="button" class="presence" data-action="open-mood" aria-label="Seu humor: ${esc(myMood?.label ?? 'não escolhido')}. Trocar">
      ${avatar(me.name)}
      <span>
        <span class="presence-name">Você</span>
        <span class="presence-mood">${myMood ? `${myMood.emoji} ${esc(myMood.label)}` : 'Escolher humor'} ${icon('chevron-down', 'icon-sm')}</span>
      </span>
    </button>
    <div class="presence">
      ${avatar(partner?.name ?? '?', partner ? 'is-partner' : 'is-empty')}
      <span>
        <span class="presence-name">${esc(partner?.name ?? 'Sua dupla')}</span>
        <span class="presence-mood">${theirMood ? `${theirMood.emoji} ${esc(theirMood.label)}` : partner ? 'Sem humor ainda' : 'Ainda não entrou'}</span>
      </span>
    </div>
    <p class="mood-sync">${esc(moodSync(me, partner))}</p>`;
}

export function moodOptions(current) {
  return MOODS.map(
    (m) => `
    <button type="button" class="mood-option ${m.key === current ? 'is-active' : ''}" data-action="set-mood" data-mood="${m.key}" aria-pressed="${m.key === current}">
      <span class="emoji" aria-hidden="true">${m.emoji}</span><span>${esc(m.label)}</span>
    </button>`,
  ).join('');
}

/* ------------------------------------------------------------------ */
/* Próxima sessão                                                      */
/* ------------------------------------------------------------------ */
export function nextSession(state) {
  const soon = Date.now() - 3 * 3600_000; // continua aparecendo até 3 h depois do início
  return state.movies
    .filter((m) => m.status === 'to_watch' && m.session_at && new Date(m.session_at).getTime() > soon)
    .sort((a, b) => new Date(a.session_at) - new Date(b.session_at))[0] ?? null;
}

export function sessionStatus(movie, state) {
  const byMe = movie.session_by === state.me.id;
  const partner = state.partner?.name ?? 'sua dupla';
  if (movie.session_confirmed_at) return { ok: true, text: byMe ? `${partner} topou` : 'Você topou' };
  return { ok: false, text: byMe ? `Esperando ${partner} topar` : `${partner} marcou. Você topa?`, needsMe: !byMe };
}

export function sessionBanner(movie, state) {
  if (!movie) return '';
  const status = sessionStatus(movie, state);
  const bg = posterUrl(movie.backdrop_path, 'w1280');
  return `
    <section class="session-banner" aria-label="Próxima sessão">
      ${bg ? `<img class="session-banner-bg" src="${esc(bg)}" alt="" decoding="async">` : ''}
      <div class="session-banner-body">
        <p class="session-kicker">${icon('calendar-days:solid', 'icon-sm')} Próxima sessão</p>
        <h2 class="display session-title">${esc(movie.title)}</h2>
        <p class="session-when">${esc(formatSession(movie.session_at))}</p>
        <p class="session-status ${status.ok ? 'is-ok' : ''}">${icon(status.ok ? 'check-circle:solid' : 'clock', 'icon-sm')} ${esc(status.text)}</p>
        <div class="session-actions">
          ${status.needsMe ? `<button type="button" class="btn btn-primary btn-sm" data-action="session-confirm" data-id="${movie.id}">${icon('check', 'icon-sm')}Topo!</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-action="session-ics" data-id="${movie.id}">${icon('arrow-down-tray', 'icon-sm')}Adicionar à agenda</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="open-detail" data-id="${movie.id}">Ver detalhes</button>
        </div>
      </div>
    </section>`;
}

/* ------------------------------------------------------------------ */
/* Pôsteres                                                            */
/* ------------------------------------------------------------------ */
export function posterCard(movie, state, view) {
  const vibe = byKey(VIBES, movie.vibe);
  const badges = [];
  if (state.newIds?.has(movie.id)) badges.push(`<span class="pill pill-new">Novo</span>`);
  if (movie.session_at && movie.status === 'to_watch') {
    badges.push(`<span class="pill pill-amber">${icon('calendar-days:solid', 'icon-sm')}${esc(formatSessionShort(movie.session_at))}</span>`);
  }
  const rating = view === 'passport' && movie.reviews.length
    ? `<span class="pill poster-rating">🍿 ${decimal(average(movie.reviews))}</span>`
    : '';
  const who = view === 'mine'
    ? `para ${esc(state.partner?.name ?? 'sua dupla')}`
    : view === 'forYou'
      ? `de ${esc(state.partner?.name ?? 'sua dupla')}`
      : `${esc(nameOf(state, movie.from_member_id))} indicou`;

  return `
    <li>
      <button type="button" class="poster" id="poster-${movie.id}" data-action="open-detail" data-id="${movie.id}" aria-label="${esc(movie.title)}, ${who}">
        <span class="poster-media">
          ${posterImg(movie)}
          ${badges.length ? `<span class="poster-badges">${badges.join('')}</span>` : ''}
          ${rating}
          <span class="poster-shade"><span>${icon('play:solid', 'icon-sm')} Ver detalhes</span></span>
        </span>
        <span class="poster-title">${esc(movie.title)}</span>
        <span class="poster-meta">
          <span>${who}</span>
          ${vibe ? `<span class="is-vibe">${vibe.emoji} ${esc(vibe.label)}</span>` : ''}
        </span>
      </button>
    </li>`;
}

export const posterGrid = (items, state, view) =>
  `<ul class="poster-grid">${items.map((m) => posterCard(m, state, view)).join('')}</ul>`;

export function sectionHead(title, note) {
  return `<div class="section-head"><h2 class="section-title">${esc(title)}</h2>${note ? `<p class="section-note">${esc(note)}</p>` : ''}</div>`;
}

/* ------------------------------------------------------------------ */
/* Passaporte: sintonia da dupla                                       */
/* ------------------------------------------------------------------ */
export function passportStats(watched, state) {
  const both = watched.filter((m) => m.reviews.length >= 2);
  const agree = both.filter((m) => Math.abs(m.reviews[0].rating - m.reviews[1].rating) <= 1).length;
  const vibeCount = {};
  for (const m of watched) vibeCount[m.vibe] = (vibeCount[m.vibe] ?? 0) + 1;
  const topVibe = byKey(VIBES, Object.entries(vibeCount).sort((a, b) => b[1] - a[1])[0]?.[0]);
  const together = watched.filter((m) => m.session_confirmed_at).length;
  const allReviews = watched.flatMap((m) => m.reviews);

  const stat = (value, label) => `<div class="stat"><p class="stat-value">${value}</p><p class="stat-label">${label}</p></div>`;
  return `
    <div class="stats">
      ${stat(watched.length, watched.length === 1 ? 'título assistido pela dupla' : 'títulos assistidos pela dupla')}
      ${stat(allReviews.length ? `🍿 ${decimal(average(allReviews))}` : '—', 'média das notas de vocês')}
      ${stat(both.length ? `${Math.round((agree / both.length) * 100)}%` : '—', both.length ? `de sintonia nas notas (${plural(both.length, 'título avaliado', 'títulos avaliados')} pelos dois)` : 'de sintonia: avaliem o mesmo título para ver')}
      ${stat(topVibe ? `${topVibe.emoji} ${esc(topVibe.label)}` : '—', together ? `vibe favorita, com ${plural(together, 'sessão marcada', 'sessões marcadas')} juntos` : 'vibe favorita da dupla')}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Vazios, convite, carregamento                                       */
/* ------------------------------------------------------------------ */
export function invitePanel(code) {
  return `
    <div class="empty">
      <span class="empty-icon">${icon('users', 'icon-lg')}</span>
      <h2 class="empty-title">Falta sua dupla</h2>
      <p class="empty-text">Mande o convite ou o código da sala. Assim que a outra pessoa entrar, vocês já podem trocar indicações.</p>
      <p class="code-display" aria-label="Código da sala ${[...code].join(' ')}">${[...code].map((c) => `<span>${esc(c)}</span>`).join('')}</p>
      <div class="flex flex-wrap justify-center gap-2 mt-5">
        <button type="button" class="btn btn-primary" data-action="copy-invite">${icon('share', 'icon-sm')}Copiar convite</button>
        <button type="button" class="btn btn-secondary" data-action="copy-code">${icon('clipboard-document', 'icon-sm')}Copiar só o código</button>
      </div>
    </div>`;
}

export function emptyState(kind, state) {
  const partner = esc(state.partner?.name ?? 'sua dupla');
  const copy = {
    forYou: {
      icon: 'film',
      title: 'Nada na sua fila ainda',
      text: `Quando ${partner} indicar um filme ou série, ele aparece aqui com a dedicatória.`,
      action: `<button type="button" class="btn btn-primary" data-action="open-recommend">${icon('plus', 'icon-sm')}Indicar algo para ${partner}</button>`,
    },
    mine: {
      icon: 'gift',
      title: 'Você ainda não indicou nada',
      text: `Escolha um título, conte por que lembrou de ${partner} e ele vai direto para a fila.`,
      action: `<button type="button" class="btn btn-primary" data-action="open-recommend">${icon('plus', 'icon-sm')}Indicar um título</button>`,
    },
    passport: {
      icon: 'heart',
      title: 'O passaporte ainda está vazio',
      text: 'Cada título marcado como assistido entra aqui, com as notas e o que cada um sentiu.',
      action: '',
    },
  }[kind];

  return `
    <div class="empty">
      <span class="empty-icon">${icon(copy.icon, 'icon-lg')}</span>
      <h2 class="empty-title">${copy.title}</h2>
      <p class="empty-text">${copy.text}</p>
      ${copy.action ? `<div class="mt-5">${copy.action}</div>` : ''}
    </div>`;
}

export function skeleton() {
  return `<ul class="poster-grid mt-8" aria-hidden="true">${'<li class="skeleton-card"></li>'.repeat(6)}</ul>`;
}

/* ------------------------------------------------------------------ */
/* Novidades                                                           */
/* ------------------------------------------------------------------ */
export function notifItem(event, unread) {
  const tag = event.movie_id ? 'button' : 'div';
  const attrs = event.movie_id ? ` type="button" data-action="notif-open" data-id="${esc(event.movie_id)}"` : '';
  return `
    <${tag} class="notif ${unread ? 'is-unread' : ''}"${attrs}>
      <span class="notif-icon">${icon(EVENT_ICONS[event.type] ?? 'bell', 'icon-sm')}</span>
      <span>
        <span class="notif-text block">${esc(event.text)}</span>
        <span class="notif-time block">${esc(timeAgo(event.created_at))}</span>
      </span>
    </${tag}>`;
}
