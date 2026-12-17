// Modal "Indicar": busca no TMDB com debounce → escolha do título → dedicatória + vibe.
import { api } from './api.js';
import { VIBES, PLATFORMS, posterUrl, matchPlatform } from './config.js';
import { $, esc, debounce, openDialog } from './utils.js';
import { icon } from './icons.js';

export function initRecommend({ getState, onCreated }) {
  const dialog = $('#dlg-recommend');
  const stepSearch = $('#rec-step-search');
  const input = $('#rec-search');
  const status = $('#rec-status');
  const results = $('#rec-results');
  const form = $('#rec-form');
  const preview = $('#rec-preview');
  const platform = $('#rec-platform');
  const providersHint = $('#rec-providers');
  const dedication = $('#rec-dedication');
  const counter = $('#rec-counter');
  const error = $('#rec-error');
  const submit = $('#rec-submit');

  let items = [];
  let selected = null;
  let searchCtrl = null;
  let detailsCtrl = null;

  // Opções fixas do formulário
  $('#rec-vibes').innerHTML = VIBES.map(
    (v) => `
      <label class="chip">
        <input type="radio" name="vibe" value="${v.key}" required>
        <span><span aria-hidden="true">${v.emoji}</span> ${esc(v.label)}</span>
      </label>`,
  ).join('');
  platform.innerHTML =
    '<option value="">Ainda não sei</option>' +
    PLATFORMS.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');

  /* ------------------------------ busca ------------------------------ */
  const setStatus = (text) => {
    status.textContent = text;
  };

  async function search(query) {
    searchCtrl?.abort();
    searchCtrl = new AbortController();
    try {
      const data = await api.searchTitles(query, searchCtrl.signal);
      if (query !== input.value.trim()) return; // o usuário já digitou outra coisa
      items = data.results;
      renderResults();
      setStatus(items.length ? `${items.length} resultado${items.length > 1 ? 's' : ''} para “${query}”` : `Nada encontrado para “${query}”. Tente o título original.`);
    } catch (err) {
      if (err.name === 'AbortError') return;
      items = [];
      renderResults();
      setStatus(err.message);
    }
  }
  const debouncedSearch = debounce(search, 350);

  input.addEventListener('input', () => {
    const query = input.value.trim();
    if (query.length < 2) {
      debouncedSearch.cancel();
      searchCtrl?.abort();
      items = [];
      renderResults();
      setStatus('Digite pelo menos 2 letras.');
      return;
    }
    setStatus('Procurando no catálogo…');
    results.setAttribute('aria-busy', 'true');
    debouncedSearch(query);
  });

  function renderResults() {
    results.removeAttribute('aria-busy');
    results.innerHTML = items
      .map((item, i) => {
        const img = posterUrl(item.poster_path, 'w185');
        return `
        <li>
          <button type="button" class="result" data-index="${i}">
            ${img ? `<img src="${esc(img)}" alt="" loading="lazy" class="result-img">` : `<span class="result-img poster-fallback">${icon(item.media_type === 'tv' ? 'tv' : 'film')}</span>`}
            <span class="result-title">${esc(item.title)}</span>
            <span class="result-meta">${item.release_year ?? 'Sem data'}, ${item.media_type === 'tv' ? 'série' : 'filme'}</span>
          </button>
        </li>`;
      })
      .join('');
  }

  results.addEventListener('click', (event) => {
    const button = event.target.closest('.result');
    if (button) choose(items[Number(button.dataset.index)]);
  });

  /* ------------------------------ escolha ------------------------------ */
  async function choose(item) {
    selected = item;
    stepSearch.hidden = true;
    form.hidden = false;
    error.textContent = '';
    providersHint.textContent = '';
    renderPreview(item, null);
    dedication.focus();

    detailsCtrl?.abort();
    detailsCtrl = new AbortController();
    try {
      const { title } = await api.titleDetails(item.media_type, item.tmdb_id, detailsCtrl.signal);
      if (selected !== item) return;
      renderPreview(item, title);
      const known = title.providers.map(matchPlatform).filter(Boolean);
      if (known.length && !platform.value) platform.value = known[0];
      providersHint.textContent = title.providers.length
        ? `No Brasil: ${title.providers.slice(0, 4).join(', ')}. Dados: JustWatch.`
        : 'Sem streaming conhecido no Brasil agora.';
    } catch (err) {
      if (err.name !== 'AbortError') providersHint.textContent = '';
    }
  }

  function renderPreview(item, details) {
    const img = posterUrl(item.poster_path, 'w185');
    const extra = details
      ? [details.genres.join(', '), details.runtime ? `${details.runtime} min` : '', details.seasons ? `${details.seasons} temporada${details.seasons > 1 ? 's' : ''}` : '']
          .filter(Boolean)
          .join(', ')
      : '';
    const overview = (details?.overview || item.overview || 'Sem sinopse disponível.').trim();
    preview.innerHTML = `
      ${img ? `<img src="${esc(img)}" alt="Pôster de ${esc(item.title)}" class="preview-img">` : `<span class="preview-img poster-fallback">${icon(item.media_type === 'tv' ? 'tv' : 'film')}</span>`}
      <div class="min-w-0">
        <p class="preview-title">${esc(item.title)}</p>
        <p class="preview-meta">${item.release_year ?? 'Sem data'}, ${item.media_type === 'tv' ? 'série' : 'filme'}${extra ? `. ${esc(extra)}` : ''}</p>
        <p class="preview-overview">${esc(overview)}</p>
      </div>`;
  }

  $('#rec-back').addEventListener('click', () => {
    selected = null;
    form.hidden = true;
    stepSearch.hidden = false;
    input.focus();
    input.select();
  });

  dedication.addEventListener('input', () => {
    counter.textContent = `${dedication.value.length}/500`;
  });

  /* ------------------------------ envio ------------------------------ */
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selected) return;
    const vibe = form.elements.vibe.value;
    const text = dedication.value.trim();
    if (!vibe) {
      error.textContent = 'Escolha a vibe da indicação.';
      return;
    }
    if (!text) {
      error.textContent = 'Escreva a dedicatória: ela é a parte mais importante do ingresso.';
      dedication.focus();
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Enviando…';
    error.textContent = '';
    try {
      const data = await api.recommend({
        tmdb_id: selected.tmdb_id,
        media_type: selected.media_type,
        platform: platform.value || null,
        vibe,
        dedication: text,
      });
      dialog.close();
      onCreated(data);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Enviar indicação';
    }
  });

  function reset() {
    searchCtrl?.abort();
    detailsCtrl?.abort();
    debouncedSearch.cancel();
    items = [];
    selected = null;
    input.value = '';
    results.innerHTML = '';
    setStatus('');
    form.reset();
    counter.textContent = '0/500';
    error.textContent = '';
    providersHint.textContent = '';
    form.hidden = true;
    stepSearch.hidden = false;
  }

  return {
    open() {
      const { partner } = getState();
      $('#rec-partner').textContent = partner?.name ?? 'sua dupla';
      reset();
      openDialog(dialog);
      input.focus();
    },
  };
}
