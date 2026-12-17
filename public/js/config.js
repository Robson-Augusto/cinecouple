// Catálogos da interface. As chaves (key) precisam bater com functions/api/[[route]].js e db/schema.sql.

export const SESSION_KEY = 'cinecouple:session:v1';
export const POLL_MS = 25_000;
export const TMDB_IMG = 'https://image.tmdb.org/t/p/';

export const posterUrl = (path, size = 'w342') => (path ? `${TMDB_IMG}${size}${path}` : null);
export const byKey = (list, key) => list.find((item) => item.key === key) ?? null;

/** Termômetro de mood: como cada pessoa está chegando no sofá hoje. */
export const MOODS = [
  { key: 'pipoca',     emoji: '🍿', label: 'Modo pipoca' },
  { key: 'chorar',     emoji: '😭', label: 'Quero chorar' },
  { key: 'rir',        emoji: '😂', label: 'Preciso rir' },
  { key: 'saudade',    emoji: '🥺', label: 'Saudade' },
  { key: 'aconchego',  emoji: '☕', label: 'Aconchego' },
  { key: 'adrenalina', emoji: '⚡', label: 'Adrenalina' },
  { key: 'pensar',     emoji: '🧠', label: 'Quero pensar' },
  { key: 'leve',       emoji: '😴', label: 'Algo leve' },
];

/** Vibe de cada indicação. */
export const VIBES = [
  { key: 'rir',       emoji: '😂', label: 'Pra rir' },
  { key: 'chorar',    emoji: '😭', label: 'Pra chorar' },
  { key: 'quentinho', emoji: '🫶', label: 'Coração quentinho' },
  { key: 'romance',   emoji: '💘', label: 'Romance' },
  { key: 'tensao',    emoji: '😱', label: 'Tensão' },
  { key: 'pensar',    emoji: '🧠', label: 'Pra pensar' },
  { key: 'nostalgia', emoji: '📼', label: 'Nostalgia' },
  { key: 'pipoca',    emoji: '🍿', label: 'Pipocão' },
];

/** Quais vibes combinam com cada humor (usado pela roleta). */
export const MOOD_TO_VIBES = {
  pipoca:     ['pipoca', 'tensao', 'rir'],
  chorar:     ['chorar', 'quentinho', 'romance'],
  rir:        ['rir', 'pipoca', 'quentinho'],
  saudade:    ['nostalgia', 'romance', 'quentinho', 'chorar'],
  aconchego:  ['quentinho', 'romance', 'rir'],
  adrenalina: ['tensao', 'pipoca'],
  pensar:     ['pensar', 'chorar', 'tensao'],
  leve:       ['rir', 'quentinho', 'pipoca'],
};

/** Reações do ritual do "assistido" (até 3 por review). */
export const REACTIONS = [
  { key: 'chorei',    emoji: '😭', label: 'Chorei' },
  { key: 'gargalhei', emoji: '🤣', label: 'Gargalhei' },
  { key: 'apaixonei', emoji: '🥰', label: 'Me apaixonei' },
  { key: 'arrepiei',  emoji: '🫨', label: 'Me arrepiei' },
  { key: 'explodiu',  emoji: '🤯', label: 'Explodiu minha cabeça' },
  { key: 'abracar',   emoji: '🫂', label: 'Queria te abraçar' },
  { key: 'coracao',   emoji: '💔', label: 'Partiu meu coração' },
  { key: 'susto',     emoji: '😱', label: 'Tomei susto' },
  { key: 'viciei',    emoji: '🔥', label: 'Viciei' },
  { key: 'pensando',  emoji: '🤔', label: 'Fiquei pensando' },
  { key: 'obraprima', emoji: '👏', label: 'Obra-prima' },
  { key: 'esperava',  emoji: '🙃', label: 'Esperava mais' },
];

export const PLATFORMS = [
  'Netflix', 'Prime Video', 'Disney+', 'Max', 'Globoplay', 'Apple TV+',
  'Paramount+', 'Crunchyroll', 'MUBI', 'Telecine', 'YouTube', 'Cinema', 'Outra',
];

/** Converte nomes de provedores do TMDB/JustWatch para a lista acima. */
export const PROVIDER_MATCH = [
  [/netflix/i, 'Netflix'],
  [/amazon|prime video/i, 'Prime Video'],
  [/disney/i, 'Disney+'],
  [/^max\b|hbo/i, 'Max'],
  [/globoplay/i, 'Globoplay'],
  [/apple tv/i, 'Apple TV+'],
  [/paramount/i, 'Paramount+'],
  [/crunchyroll/i, 'Crunchyroll'],
  [/mubi/i, 'MUBI'],
  [/telecine/i, 'Telecine'],
  [/youtube/i, 'YouTube'],
];

export function matchPlatform(providerName) {
  const hit = PROVIDER_MATCH.find(([re]) => re.test(providerName));
  return hit ? hit[1] : null;
}

/** Ícone (Heroicons) de cada tipo de novidade. */
export const EVENT_ICONS = {
  recommend: 'gift',
  review: 'heart',
  mood: 'face-smile',
  nudge: 'hand-raised',
  session: 'calendar-days',
  session_ok: 'check-circle',
  session_cancel: 'x-circle',
};
