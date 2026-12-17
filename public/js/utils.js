export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escapa qualquer texto vindo do usuário ou da API antes de ir para innerHTML. */
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function debounce(fn, wait = 350) {
  let timer;
  const debounced = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  debounced.cancel = () => clearTimeout(timer);
  return debounced;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "17 dez 2026" — usado nos carimbos do passaporte. */
export function stampDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function timeAgo(iso) {
  if (!iso) return '';
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 90) return 'agora há pouco';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? 'ontem' : `há ${days} dias`;
  return `em ${stampDate(iso)}`;
}

export const pad = (n, len = 3) => String(n ?? 0).padStart(len, '0');
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Inteiro aleatório em [0, max) usando crypto (sorteio justo na roleta). */
export function randomInt(max) {
  return crypto.getRandomValues(new Uint32Array(1))[0] % max;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement('textarea'), { value: text });
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export function toast(message, tone = 'default') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  el.textContent = message;
  host.append(el);
  requestAnimationFrame(() => el.classList.add('is-in'));
  setTimeout(() => {
    el.classList.remove('is-in');
    el.addEventListener('transitionend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 600);
  }, tone === 'error' ? 5200 : 3600);
}

/** Abre um <dialog> como modal e devolve o foco a quem abriu ao fechar. */
export function openDialog(dialog) {
  const opener = document.activeElement;
  dialog.addEventListener('close', () => opener?.focus?.({ preventScroll: true }), { once: true });
  dialog.showModal();
}

export const initial = (name) => ([...String(name ?? '?').trim()][0] ?? '?').toUpperCase();

const sessionFmt = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});
/** "sáb, 20 de dez, 21:00" no fuso do aparelho. */
export const formatSession = (iso) => (iso ? sessionFmt.format(new Date(iso)).replace(/\./g, '') : '');

/** Valor para <input type="datetime-local"> no fuso do aparelho. */
export function toLocalInput(date) {
  const d = new Date(date);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Baixa um .ics com a sessão (abre no Google Agenda, Apple Calendário, Outlook). */
export function downloadIcs({ id, title, start, minutes = 120, description = '' }) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const escape = (s) => String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\n/g, '\\n');
  const begin = new Date(start);
  const end = new Date(begin.getTime() + minutes * 60_000);
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CineCouple//PT-BR', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${id}@cinecouple`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(begin)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escape(`🎬 ${title}`)}`,
    `DESCRIPTION:${escape(description)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', `DESCRIPTION:${escape(`Sessão de ${title} em 30 minutos`)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'sessao-cinecouple.ics' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const shortSessionFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
/** "sáb 21:00" para o selo no pôster. */
export const formatSessionShort = (iso) => (iso ? shortSessionFmt.format(new Date(iso)).replace(/\./g, '').replace(',', '') : '');
