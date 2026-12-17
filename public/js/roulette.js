// Roleta "O que vamos ver hoje?": uma fita de pôsteres que desacelera até o sorteado.
import { MOOD_TO_VIBES, VIBES, posterUrl, byKey } from './config.js';
import { $, esc, randomInt, reducedMotion, openDialog } from './utils.js';
import { icon } from './icons.js';

const REEL_LENGTH = 26; // quantos pôsteres passam antes do sorteado

export function initRoulette({ getState, onShow }) {
  const dialog = $('#dlg-roulette');
  const form = $('#roulette-form');
  const marquee = $('#roulette-marquee');
  const viewport = $('#roulette-window');
  const strip = $('#roulette-strip');
  const result = $('#roulette-result');
  const note = $('#roulette-note');
  const spinButton = $('#roulette-spin');
  let spinning = false;
  let winner = null;

  function buildPool() {
    const { movies, me, partner, members } = getState();
    const myMood = members.find((m) => m.id === me.id)?.mood;
    let pool = movies.filter((m) => m.status === 'to_watch');

    const source = form.elements.source.value;
    if (source === 'forMe') pool = pool.filter((m) => m.to_member_id === me.id);
    if (source === 'forPartner') pool = pool.filter((m) => m.to_member_id !== me.id);

    let message = '';
    if (form.elements.matchMood.checked) {
      const wanted = new Set([...(MOOD_TO_VIBES[myMood] ?? []), ...(MOOD_TO_VIBES[partner?.mood] ?? [])]);
      if (!wanted.size) {
        message = 'Escolham o humor no topo para filtrar pelo clima. Sorteei entre todos.';
      } else {
        const matching = pool.filter((m) => wanted.has(m.vibe));
        if (matching.length) pool = matching;
        else if (pool.length) message = 'Nada na fila combina com o humor de hoje. Sorteei entre todos.';
      }
    }
    return { pool, message };
  }

  function tile(movie) {
    const img = posterUrl(movie.poster_path, 'w342');
    return `<li class="reel-tile">${
      img
        ? `<img src="${esc(img)}" alt="" decoding="async">`
        : `<span class="poster-fallback">${icon(movie.media_type === 'tv' ? 'tv' : 'film')}</span>`
    }</li>`;
  }

  function showResult(movie) {
    const { me, partner } = getState();
    const vibe = byKey(VIBES, movie.vibe);
    const from = movie.from_member_id === me.id ? 'Você' : partner?.name ?? 'Sua dupla';
    const to = movie.to_member_id === me.id ? 'você' : partner?.name ?? 'sua dupla';
    result.innerHTML = `
      <p class="display roulette-title">${esc(movie.title)}</p>
      <p class="text-sm text-mute mt-1">${esc(from)} indicou para ${esc(to)}${movie.platform ? `, em ${esc(movie.platform)}` : ''}${vibe ? `. ${vibe.emoji} ${esc(vibe.label)}` : ''}</p>
      <blockquote class="roulette-dedication">“${esc(movie.dedication)}”</blockquote>
      <div class="flex flex-wrap justify-center gap-2 mt-4">
        <button type="button" class="btn btn-secondary" data-roulette="again">${icon('arrow-path', 'icon-sm')}Girar de novo</button>
        <button type="button" class="btn btn-primary" data-roulette="show">${icon('play:solid', 'icon-sm')}Ver detalhes</button>
      </div>`;
    result.hidden = false;
    spinButton.hidden = true;
    result.querySelector('[data-roulette="show"]').focus();
  }

  function spin() {
    if (spinning) return;
    const { pool, message } = buildPool();
    note.textContent = message;
    result.hidden = true;
    spinButton.hidden = false;

    if (!pool.length) {
      strip.innerHTML = '';
      strip.style.transition = 'none';
      strip.style.transform = 'translateY(0)';
      note.textContent = 'Nada na fila com esses filtros. Indiquem algo um para o outro primeiro.';
      return;
    }

    winner = pool[randomInt(pool.length)];
    const reel = Array.from({ length: REEL_LENGTH }, () => pool[randomInt(pool.length)]);
    reel.push(winner);
    strip.innerHTML = reel.map(tile).join('');

    const tileHeight = viewport.clientHeight;
    const distance = (reel.length - 1) * tileHeight;
    strip.style.transition = 'none';
    strip.style.transform = 'translateY(0)';

    if (reducedMotion()) {
      strip.style.transform = `translateY(-${distance}px)`;
      showResult(winner);
      return;
    }

    spinning = true;
    spinButton.disabled = true;
    marquee.classList.add('is-spinning');
    void strip.offsetHeight; // força o reflow antes da transição
    strip.style.transition = 'transform 3.6s cubic-bezier(.12,.75,.12,1)';
    strip.style.transform = `translateY(-${distance}px)`;

    const finish = () => {
      spinning = false;
      spinButton.disabled = false;
      marquee.classList.remove('is-spinning');
      marquee.classList.add('is-landed');
      setTimeout(() => marquee.classList.remove('is-landed'), 900);
      showResult(winner);
    };
    strip.addEventListener('transitionend', finish, { once: true });
  }

  spinButton.addEventListener('click', spin);
  result.addEventListener('click', (event) => {
    const action = event.target.closest('[data-roulette]')?.dataset.roulette;
    if (action === 'again') spin();
    if (action === 'show' && winner) {
      dialog.close();
      onShow(winner);
    }
  });

  return {
    open() {
      const { partner } = getState();
      $('#roulette-partner-label').textContent = `Só para ${partner?.name ?? 'minha dupla'}`;
      result.hidden = true;
      spinButton.hidden = false;
      note.textContent = '';
      strip.innerHTML = `<li class="reel-tile reel-idle">${icon('sparkles')}</li>`;
      strip.style.transition = 'none';
      strip.style.transform = 'translateY(0)';
      openDialog(dialog);
      spinButton.focus();
    },
  };
}
