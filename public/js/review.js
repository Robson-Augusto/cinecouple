// O ritual do "assistido": até 3 reações, nota em baldes de pipoca e uma mensagem.
import { api } from './api.js';
import { REACTIONS, posterUrl } from './config.js';
import { $, $$, esc, openDialog } from './utils.js';

const MAX_REACTIONS = 3;
const RATING_WORDS = ['', 'Não foi pra mim', 'Teve seus momentos', 'Gostei', 'Amei', 'Vai pro coração'];

export function initReview({ getState, onSaved }) {
  const dialog = $('#dlg-review');
  const form = $('#review-form');
  const head = $('#review-head');
  const reactionsBox = $('#review-reactions');
  const reactionsCount = $('#review-reactions-count');
  const ratingBox = $('#review-rating');
  const ratingWord = $('#review-rating-word');
  const message = $('#review-message');
  const counter = $('#review-counter');
  const error = $('#review-error');
  const submit = $('#review-submit');
  let movie = null;

  reactionsBox.innerHTML = REACTIONS.map(
    (r) => `
      <label class="chip">
        <input type="checkbox" name="reaction" value="${r.key}">
        <span><span aria-hidden="true">${r.emoji}</span> ${esc(r.label)}</span>
      </label>`,
  ).join('');

  ratingBox.innerHTML = [1, 2, 3, 4, 5]
    .map(
      (n) => `
      <label class="bucket" title="${RATING_WORDS[n]}">
        <input type="radio" name="rating" value="${n}" class="sr-only">
        <span aria-hidden="true">🍿</span>
        <span class="sr-only">${n} de 5 baldes: ${RATING_WORDS[n]}</span>
      </label>`,
    )
    .join('');

  const checkedReactions = () => $$('input[name="reaction"]:checked', reactionsBox);

  function syncReactions() {
    const count = checkedReactions().length;
    reactionsCount.textContent = `${count} de ${MAX_REACTIONS}`;
    $$('input[name="reaction"]', reactionsBox).forEach((box) => {
      box.disabled = !box.checked && count >= MAX_REACTIONS;
    });
  }

  function paintBuckets(value) {
    $$('.bucket', ratingBox).forEach((label, i) => label.classList.toggle('is-on', i < value));
    ratingWord.textContent = value ? RATING_WORDS[value] : 'Toque nos baldes';
  }
  const currentRating = () => Number(form.elements.rating.value || 0);

  reactionsBox.addEventListener('change', syncReactions);
  ratingBox.addEventListener('change', () => paintBuckets(currentRating()));
  ratingBox.addEventListener('mouseover', (e) => {
    const label = e.target.closest('.bucket');
    if (label) paintBuckets($$('.bucket', ratingBox).indexOf(label) + 1);
  });
  ratingBox.addEventListener('mouseleave', () => paintBuckets(currentRating()));
  message.addEventListener('input', () => {
    counter.textContent = `${message.value.length}/1000`;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const rating = currentRating();
    if (!rating) {
      error.textContent = 'Escolha de 1 a 5 baldes de pipoca.';
      ratingBox.querySelector('input')?.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Salvando…';
    error.textContent = '';
    try {
      await api.saveReview(movie.id, {
        reactions: checkedReactions().map((box) => box.value),
        rating,
        message: message.value.trim(),
      });
      dialog.close();
      onSaved(movie);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Salvar no passaporte';
    }
  });

  return {
    open(target) {
      const { me } = getState();
      movie = target;
      const existing = movie.reviews.find((r) => r.member_id === me.id);
      form.reset();
      error.textContent = '';

      const img = posterUrl(movie.poster_path, 'w185');
      head.innerHTML = `
        ${img ? `<img src="${esc(img)}" alt="" class="review-thumb">` : ''}
        <div class="min-w-0">
          <h2 id="review-title" class="sheet-title">Como foi assistir ${esc(movie.title)}?</h2>
          <p class="text-sm text-mute mt-1">${existing ? 'Você pode ajustar o que escreveu.' : 'Isso vira um carimbo no passaporte de vocês.'}</p>
        </div>`;

      if (existing) {
        $$('input[name="reaction"]', reactionsBox).forEach((box) => {
          box.checked = existing.reactions.includes(box.value);
        });
        const radio = $(`input[name="rating"][value="${existing.rating}"]`, ratingBox);
        if (radio) radio.checked = true;
        message.value = existing.message ?? '';
      }
      counter.textContent = `${message.value.length}/1000`;
      syncReactions();
      paintBuckets(currentRating());
      openDialog(dialog);
    },
  };
}
