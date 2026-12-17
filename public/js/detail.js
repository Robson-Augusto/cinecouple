// Detalhe do título: imagem de fundo, trailer, dedicatória, reviews e sessão marcada.
import { api } from './api.js';
import { VIBES, REACTIONS, posterUrl, byKey, matchPlatform } from './config.js';
import { $, esc, formatSession, toLocalInput, downloadIcs, stampDate, pad, toast, openDialog } from './utils.js';
import { icon } from './icons.js';
import { avatar, nameOf, typeLabel, sessionStatus } from './render.js';

const details = new Map(); // cache do TMDB por "tipo:id"
const keyOf = (m) => `${m.media_type}:${m.tmdb_id}`;

function buckets(rating) {
  return `<span class="buckets" role="img" aria-label="${rating} de 5 baldes de pipoca">${[1, 2, 3, 4, 5]
    .map((n) => `<span class="${n <= rating ? 'on' : 'off'}" aria-hidden="true">🍿</span>`)
    .join('')}</span>`;
}

/** Exportado para o banner da página principal usar as mesmas ações. */
export function sessionIcs(movie) {
  const extra = details.get(keyOf(movie));
  downloadIcs({
    id: movie.id,
    title: movie.title,
    start: movie.session_at,
    minutes: extra?.runtime || (movie.media_type === 'tv' ? 60 : 120),
    description: `Sessão marcada no CineCouple.${movie.platform ? ` Onde: ${movie.platform}.` : ''}`,
  });
}

export function initDetail({ getState, refresh, openReview }) {
  const dialog = $('#dlg-detail');
  let movieId = null;
  let playing = false;
  let editingSession = false;
  let busy = false;

  const current = () => getState().movies.find((m) => m.id === movieId) ?? null;

  /* ------------------------------ partes ------------------------------ */
  function hero(movie, extra) {
    if (playing && extra?.trailer) {
      return `
        <div class="detail-hero is-playing">
          <iframe src="https://www.youtube-nocookie.com/embed/${esc(extra.trailer.key)}?autoplay=1&rel=0&playsinline=1"
                  title="${esc(extra.trailer.name)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen"></iframe>
          <button type="button" class="icon-btn detail-close" data-action="close-dialog" aria-label="Fechar">${icon('x-mark')}</button>
        </div>`;
    }
    const backdrop = posterUrl(movie.backdrop_path || extra?.backdrop_path, 'w1280') || posterUrl(movie.poster_path, 'w780');
    return `
      <div class="detail-hero">
        ${backdrop ? `<img src="${esc(backdrop)}" alt="" decoding="async">` : ''}
        <button type="button" class="icon-btn detail-close" data-action="close-dialog" aria-label="Fechar">${icon('x-mark')}</button>
      </div>`;
  }

  function actions(movie, state, extra) {
    const mine = movie.from_member_id === state.me.id;
    const myReview = movie.reviews.find((r) => r.member_id === state.me.id);
    const out = [];
    if (movie.status === 'to_watch') {
      out.push(`<button type="button" class="btn btn-primary" data-detail="review">${icon('check-circle:solid', 'icon-sm')}${mine ? 'Assistimos juntos' : 'Marcar como assistido'}</button>`);
    } else {
      out.push(myReview
        ? `<button type="button" class="btn btn-secondary" data-detail="review">${icon('pencil-square', 'icon-sm')}Editar minha impressão</button>`
        : `<button type="button" class="btn btn-primary" data-detail="review">${icon('heart:solid', 'icon-sm')}Contar o que eu senti</button>`);
    }
    if (!extra) out.push(`<button type="button" class="btn btn-secondary" disabled>${icon('play:solid', 'icon-sm')}Trailer</button>`);
    else if (extra.trailer) out.push(`<button type="button" class="btn btn-light" data-detail="trailer">${icon('play:solid', 'icon-sm')}${extra.trailer.dubbed ? 'Trailer dublado' : 'Trailer'}</button>`);
    if (mine && movie.status === 'to_watch') {
      out.push(`<button type="button" class="btn btn-secondary" data-detail="nudge">${icon('hand-raised', 'icon-sm')}Cutucar ${esc(state.partner?.name ?? '')}</button>`);
    }
    return out.join('');
  }

  function dedication(movie, state) {
    const fromName = nameOf(state, movie.from_member_id);
    const caption = movie.from_member_id === state.me.id
      ? `Você, ao indicar para ${esc(state.partner?.name ?? 'sua dupla')}`
      : `${esc(fromName)}, ao indicar para você`;
    return `
      <figure class="dedication">
        <blockquote>“${esc(movie.dedication)}”</blockquote>
        <figcaption>${avatar(fromName === 'Você' ? state.me.name : fromName, movie.from_member_id === state.me.id ? '' : 'is-partner')}${caption}</figcaption>
      </figure>`;
  }

  function reviews(movie, state) {
    if (!movie.reviews.length) return '';
    const cards = movie.reviews.map((r) => {
      const who = nameOf(state, r.member_id);
      const reacts = r.reactions.map((k) => byKey(REACTIONS, k)).filter(Boolean);
      return `
        <article class="review-card">
          <div class="review-top">
            <span class="review-who">${avatar(who === 'Você' ? state.me.name : who, r.member_id === state.me.id ? '' : 'is-partner')}${esc(who)}</span>
            ${buckets(r.rating)}
          </div>
          ${reacts.length ? `<p class="review-reactions">${reacts.map((x) => `<span class="reaction">${x.emoji} ${esc(x.label)}</span>`).join('')}</p>` : ''}
          ${r.message ? `<p class="review-message">${esc(r.message)}</p>` : ''}
        </article>`;
    }).join('');
    return `<section><h3 class="detail-h">O que vocês sentiram</h3><div class="reviews">${cards}</div></section>`;
  }

  function sessionBox(movie, state) {
    if (movie.status !== 'to_watch') {
      return movie.session_confirmed_at
        ? `<div class="session-box"><p>${icon('calendar-days', 'icon-sm inline -mt-0.5 mr-1')}Vocês marcaram e assistiram juntos.</p></div>`
        : '';
    }
    if (editingSession || !movie.session_at) {
      if (!editingSession) {
        return `
          <div class="session-box">
            <p class="font-semibold">Ver juntos?</p>
            <p class="text-mute mt-1">Marquem dia e hora. ${esc(state.partner?.name ?? 'Sua dupla')} recebe o convite para topar.</p>
            <button type="button" class="btn btn-secondary btn-sm mt-3" data-detail="session-edit">${icon('calendar-days', 'icon-sm')}Marcar sessão</button>
          </div>`;
      }
      const suggestion = new Date();
      suggestion.setDate(suggestion.getDate() + (suggestion.getHours() >= 20 ? 1 : 0));
      suggestion.setHours(21, 0, 0, 0);
      const value = movie.session_at ? toLocalInput(movie.session_at) : toLocalInput(suggestion);
      return `
        <form class="session-box" data-detail-form="session">
          <label for="session-at" class="field-label">Dia e hora da sessão</label>
          <input id="session-at" name="at" type="datetime-local" class="field" required value="${value}" min="${toLocalInput(new Date())}">
          <div class="flex gap-2 mt-3">
            <button type="submit" class="btn btn-primary btn-sm">Salvar sessão</button>
            <button type="button" class="btn btn-ghost btn-sm" data-detail="session-cancel-edit">Cancelar</button>
          </div>
        </form>`;
    }
    const status = sessionStatus(movie, state);
    return `
      <div class="session-box">
        <p class="font-semibold">${icon('calendar-days:solid', 'icon-sm inline -mt-0.5 mr-1 text-amber')}${esc(formatSession(movie.session_at))}</p>
        <p class="mt-1 ${status.ok ? 'text-green-300' : 'text-mute'}">${esc(status.text)}</p>
        <div class="flex flex-wrap gap-2 mt-3">
          ${status.needsMe ? `<button type="button" class="btn btn-primary btn-sm" data-detail="session-confirm">${icon('check', 'icon-sm')}Topo!</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-detail="session-ics">${icon('arrow-down-tray', 'icon-sm')}Agenda</button>
          <button type="button" class="btn btn-ghost btn-sm" data-detail="session-edit">Remarcar</button>
          <button type="button" class="btn btn-ghost btn-sm btn-danger" data-detail="session-delete">Desmarcar</button>
        </div>
      </div>`;
  }

  function facts(movie, state, extra) {
    const vibe = byKey(VIBES, movie.vibe);
    const rows = [
      ['Indicado por', esc(nameOf(state, movie.from_member_id))],
      ['Para', esc(movie.to_member_id === state.me.id ? 'Você' : state.partner?.name ?? 'Sua dupla')],
      ['Quando', stampDate(movie.created_at)],
      vibe ? ['Vibe', `${vibe.emoji} ${esc(vibe.label)}`] : null,
      movie.watched_at ? ['Assistido em', stampDate(movie.watched_at)] : null,
      extra?.providers?.length ? ['No Brasil', esc(extra.providers.slice(0, 4).join(', '))] : null,
      ['Ingresso', `Nº ${pad(movie.ticket_no)}`],
    ].filter(Boolean);
    return `<dl class="detail-facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }

  /* ------------------------------ render ------------------------------ */
  function render() {
    const movie = current();
    if (!movie) {
      if (dialog.open) dialog.close();
      return;
    }
    const state = getState();
    const extra = details.get(keyOf(movie));
    const platform = movie.platform || extra?.providers?.map(matchPlatform).find(Boolean);
    const meta = [
      movie.release_year ? `<span>${movie.release_year}</span>` : '',
      `<span>${typeLabel(movie.media_type)}</span>`,
      extra?.runtime ? `<span>${extra.runtime} min</span>` : '',
      extra?.seasons ? `<span>${extra.seasons} temporada${extra.seasons > 1 ? 's' : ''}</span>` : '',
      extra?.genres?.length ? `<span>${esc(extra.genres.join(', '))}</span>` : '',
      platform ? `<span class="is-platform">${icon('tv', 'icon-sm')}${esc(platform)}</span>` : '',
    ].join('');
    const mine = movie.from_member_id === state.me.id;

    dialog.innerHTML = `
      ${hero(movie, extra)}
      <div class="detail-heading">
        <h2 id="detail-title" class="display detail-title">${esc(movie.title)}</h2>
        <p class="detail-meta">${meta}</p>
        <div class="detail-actions">${actions(movie, state, extra)}</div>
      </div>
      <div class="detail-body">
        <div class="grid gap-7 content-start">
          ${dedication(movie, state)}
          <section>
            <h3 class="detail-h">Sinopse</h3>
            <p class="detail-overview">${esc(movie.overview || extra?.overview || 'Sem sinopse disponível.')}</p>
          </section>
          ${reviews(movie, state)}
        </div>
        <aside class="detail-aside">
          ${sessionBox(movie, state)}
          ${facts(movie, state, extra)}
          ${mine && movie.status === 'to_watch' ? `<button type="button" class="btn btn-danger btn-sm justify-self-start" data-detail="remove">${icon('trash', 'icon-sm')}Retirar indicação</button>` : ''}
        </aside>
      </div>`;
  }

  async function loadExtra(movie) {
    const key = keyOf(movie);
    if (details.has(key)) return;
    try {
      const { title } = await api.titleDetails(movie.media_type, movie.tmdb_id);
      details.set(key, title);
    } catch {
      details.set(key, { trailer: null, providers: [], genres: [] });
    }
    if (movieId === movie.id && !playing) render();
  }

  /* ------------------------------ ações ------------------------------ */
  async function run(task, success) {
    if (busy) return;
    busy = true;
    try {
      await task();
      if (success) toast(success);
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = false;
      if (dialog.open && !playing) render();
    }
  }

  const partnerName = () => getState().partner?.name ?? 'sua dupla';

  const handlers = {
    review: () => openReview(current()),
    trailer: () => {
      playing = true;
      render();
    },
    nudge: () => run(() => api.nudge(movieId), `Cutucada enviada. ${partnerName()} vai receber o aviso 👀`),
    'session-edit': () => {
      editingSession = true;
      render();
      $('#session-at', dialog)?.focus();
    },
    'session-cancel-edit': () => {
      editingSession = false;
      render();
    },
    'session-confirm': () => run(() => api.confirmSession(movieId), 'Sessão confirmada. Bom filme!'),
    'session-delete': () => {
      if (!confirm('Desmarcar a sessão?')) return;
      run(() => api.cancelSession(movieId), 'Sessão desmarcada.');
    },
    'session-ics': () => sessionIcs(current()),
    remove: () => {
      const movie = current();
      if (!confirm(`Retirar “${movie.title}” da fila de ${partnerName()}?`)) return;
      run(async () => {
        await api.removeMovie(movie.id);
        dialog.close();
      }, `“${movie.title}” foi retirado.`);
    },
  };

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) return dialog.close();
    const action = event.target.closest('[data-detail]')?.dataset.detail;
    if (action && handlers[action]) handlers[action]();
  });

  dialog.addEventListener('submit', (event) => {
    if (!event.target.matches('[data-detail-form="session"]')) return;
    event.preventDefault();
    const value = event.target.elements.at.value;
    if (!value) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    editingSession = false;
    run(() => api.setSession(movieId, new Date(value).toISOString(), tz), `Sessão marcada. ${partnerName()} vai receber o convite.`);
  });

  dialog.addEventListener('close', () => {
    movieId = null;
    playing = false;
    editingSession = false;
    dialog.innerHTML = '';
  });

  return {
    open(movie) {
      movieId = movie.id;
      playing = false;
      editingSession = false;
      render();
      if (!dialog.open) openDialog(dialog);
      dialog.scrollTop = 0;
      loadExtra(movie);
    },
    /** Atualiza o detalhe aberto depois de um refresh (sem reiniciar o trailer). */
    update() {
      if (dialog.open && !playing && !editingSession) render();
    },
    isOpen: () => dialog.open,
  };
}
