/**
 * CineCouple · API (Cloudflare Pages Functions) · v2
 * ---------------------------------------------------------------------------
 * Um único arquivo catch-all atende tudo em /api/*.
 *
 *   POST   /api/rooms                         cria sala + pessoa 1        (público)
 *   POST   /api/rooms/join                    entra como pessoa 2         (público)
 *   GET    /api/tmdb/trending                 pôsteres da tela inicial    (público)
 *   GET    /api/room                          estado completo da sala
 *   GET    /api/events?after=ID               novidades da dupla (usado pelo service worker)
 *   POST   /api/me/seen                       marca novidades como vistas
 *   PATCH  /api/me/mood                       atualiza meu humor
 *   GET    /api/tmdb?query=...                busca multi no TMDB
 *   GET    /api/tmdb/details?type&id          detalhes, trailer e onde assistir
 *   POST   /api/movies                        nova indicação para a dupla
 *   DELETE /api/movies/:id                    retira indicação pendente
 *   POST   /api/movies/:id/reviews            review emocional (cria ou edita)
 *   POST   /api/movies/:id/nudge              cutuca a dupla para assistir
 *   PUT    /api/movies/:id/session            marca ou remarca uma sessão
 *   POST   /api/movies/:id/session/confirm    a outra pessoa topa a sessão
 *   DELETE /api/movies/:id/session            desmarca a sessão
 *   POST   /api/push                          inscreve este aparelho para notificações
 *   DELETE /api/push                          cancela a inscrição
 *
 * Sessão = headers X-Room-Code + X-Member-Token. O token (64 hex) é gerado
 * aqui, devolvido uma única vez ao aparelho e gravado no banco só como SHA-256.
 *
 * Variáveis de ambiente (Settings → Variables and Secrets no Cloudflare Pages):
 *   DATABASE_URL       string de conexão do Neon (postgresql://...)
 *   TMDB_API_KEY       chave v3 do TMDB ou o "API Read Access Token" (v4)
 *   VAPID_PUBLIC_KEY   } opcionais: ligam as notificações push.
 *   VAPID_PRIVATE_KEY  } Gere com: node scripts/gerar-chaves-vapid.mjs
 *   VAPID_SUBJECT      } ex.: mailto:voce@email.com
 */
import { neon } from '@neondatabase/serverless';

/* ------------------------------------------------------------------------ */
/* Catálogos (mantenha em sincronia com public/js/config.js e db/schema.sql) */
/* ------------------------------------------------------------------------ */
const MOODS = {
  pipoca: ['🍿', 'Modo pipoca'],
  chorar: ['😭', 'Quero chorar'],
  rir: ['😂', 'Preciso rir'],
  saudade: ['🥺', 'Saudade'],
  aconchego: ['☕', 'Aconchego'],
  adrenalina: ['⚡', 'Adrenalina'],
  pensar: ['🧠', 'Quero pensar'],
  leve: ['😴', 'Algo leve'],
};
const VIBES = ['rir', 'chorar', 'quentinho', 'tensao', 'pensar', 'nostalgia', 'pipoca', 'romance'];
const REACTIONS = [
  'chorei', 'gargalhei', 'apaixonei', 'arrepiei', 'explodiu', 'abracar',
  'coracao', 'susto', 'viciei', 'pensando', 'obraprima', 'esperava',
];

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31 símbolos, sem I L O 0 1
const CODE_RE = /^[A-HJKMNP-Z2-9]{6}$/;
const TOKEN_RE = /^[a-f0-9]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TMDB_BASE = 'https://api.themoviedb.org/3';
const MAX_BODY_BYTES = 8 * 1024;
const FEED_SIZE = 40;
const NUDGE_COOLDOWN_HOURS = 12;

/* ------------------------------------------------------------------------ */
/* Infra                                                                    */
/* ------------------------------------------------------------------------ */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

/** Lê do binding do Pages (context.env) e, se existir, de process.env (nodejs_compat). */
function readEnv(env, key) {
  return env?.[key] ?? globalThis.process?.env?.[key];
}

const routes = [
  { method: 'POST',   path: ['rooms'],                               handler: createRoom,     auth: false },
  { method: 'POST',   path: ['rooms', 'join'],                       handler: joinRoom,       auth: false },
  { method: 'GET',    path: ['tmdb', 'trending'],                    handler: tmdbTrending,   auth: false },
  { method: 'GET',    path: ['room'],                                handler: getRoom,        auth: true },
  { method: 'GET',    path: ['events'],                              handler: getEvents,      auth: true },
  { method: 'POST',   path: ['me', 'seen'],                          handler: markSeen,       auth: true },
  { method: 'PATCH',  path: ['me', 'mood'],                          handler: updateMood,     auth: true },
  { method: 'GET',    path: ['tmdb'],                                handler: tmdbSearch,     auth: true },
  { method: 'GET',    path: ['tmdb', 'details'],                     handler: tmdbDetails,    auth: true },
  { method: 'POST',   path: ['movies'],                              handler: createMovie,    auth: true },
  { method: 'DELETE', path: ['movies', ':id'],                       handler: deleteMovie,    auth: true },
  { method: 'POST',   path: ['movies', ':id', 'reviews'],            handler: saveReview,     auth: true },
  { method: 'POST',   path: ['movies', ':id', 'nudge'],              handler: nudge,          auth: true },
  { method: 'PUT',    path: ['movies', ':id', 'session'],            handler: setSession,     auth: true },
  { method: 'POST',   path: ['movies', ':id', 'session', 'confirm'], handler: confirmSession, auth: true },
  { method: 'DELETE', path: ['movies', ':id', 'session'],            handler: cancelSession,  auth: true },
  { method: 'POST',   path: ['push'],                                handler: subscribePush,  auth: true },
  { method: 'DELETE', path: ['push'],                                handler: unsubscribePush, auth: true },
];

function matchRoute(method, segments) {
  let pathMatched = false;
  for (const route of routes) {
    if (route.path.length !== segments.length) continue;
    const params = {};
    const ok = route.path.every((part, i) => {
      if (part.startsWith(':')) {
        try {
          params[part.slice(1)] = decodeURIComponent(segments[i]);
        } catch {
          throw new HttpError(400, 'Endereço inválido.');
        }
        return true;
      }
      return part === segments[i];
    });
    if (!ok) continue;
    pathMatched = true;
    if (route.method === method) return { route, params };
  }
  if (pathMatched) throw new HttpError(405, 'Método não permitido nesta rota.');
  throw new HttpError(404, 'Rota não encontrada.');
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const segments = url.pathname
    .replace(/^\/api\/?/, '')
    .split('/')
    .filter(Boolean);

  try {
    const { route, params } = matchRoute(request.method, segments);

    const databaseUrl = readEnv(env, 'DATABASE_URL');
    if (!databaseUrl) throw new HttpError(500, 'DATABASE_URL não configurada no Cloudflare Pages.');

    const ctx = {
      request,
      url,
      env,
      params,
      sql: neon(databaseUrl),
      // Tarefas que continuam depois da resposta (ex.: enviar push)
      waitUntil: (promise) => (context.waitUntil ? context.waitUntil(promise) : promise),
    };
    if (route.auth) ctx.me = await authenticate(ctx);
    return await route.handler(ctx);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error('[cinecouple]', err);
    return json({ error: 'Algo falhou no servidor. Tente de novo em instantes.' }, 500);
  }
}

/* ------------------------------------------------------------------------ */
/* Helpers de segurança e validação                                         */
/* ------------------------------------------------------------------------ */
const textEncoder = new TextEncoder();

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(text))));
}

/** Código de 6 caracteres sem viés de módulo (rejection sampling). */
function generateRoomCode() {
  let code = '';
  const limit = 256 - (256 % CODE_ALPHABET.length); // 248
  while (code.length < 6) {
    for (const byte of crypto.getRandomValues(new Uint8Array(12))) {
      if (byte < limit && code.length < 6) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return code;
}

function normalizeCode(value) {
  const code = String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** Remove caracteres de controle; mantém quebras de linha só se multiline. */
function cleanText(value, { max, multiline = false } = {}) {
  let text = String(value ?? '').normalize('NFC');
  text = multiline
    ? text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : text.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  text = text.trim();
  if (max && [...text].length > max) throw new HttpError(400, `Texto muito longo (máximo de ${max} caracteres).`);
  return text;
}

function cleanName(value) {
  const name = cleanText(value, { max: 30 });
  if (!name) throw new HttpError(400, 'Diga como você quer ser chamado(a) na sala.');
  return name;
}

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, 'Conteúdo grande demais.');
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
    return data;
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
}

function requireUuid(value) {
  if (!UUID_RE.test(String(value ?? ''))) throw new HttpError(404, 'Título não encontrado nesta sala.');
  return value;
}

function validTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: tz });
    return tz;
  } catch {
    return 'America/Sao_Paulo';
  }
}

async function authenticate({ request, sql }) {
  const code = normalizeCode(request.headers.get('x-room-code'));
  const token = String(request.headers.get('x-member-token') ?? '').toLowerCase();
  if (!code || !TOKEN_RE.test(token)) throw new HttpError(401, 'Sessão inválida. Entre na sala de novo.');

  const tokenHash = await sha256Hex(token);
  const rows = await sql`
    SELECT m.id, m.room_id, m.slot, m.name, m.last_seen_event_id, r.code
      FROM members m
      JOIN rooms r ON r.id = m.room_id
     WHERE r.code = ${code} AND m.token_hash = ${tokenHash}
     LIMIT 1`;
  if (!rows.length) throw new HttpError(401, 'Sessão inválida. Entre na sala de novo.');
  return rows[0];
}

/* ------------------------------------------------------------------------ */
/* Eventos (histórico da sala) e textos das notificações                    */
/* ------------------------------------------------------------------------ */
function formatWhen(iso, tz) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
      timeZone: validTimeZone(tz),
    }).format(new Date(iso)).replace(/\./g, '');
  } catch {
    return 'uma data marcada';
  }
}

function eventText(event, names) {
  const who = names[event.actor_id] ?? 'Sua dupla';
  const d = event.data ?? {};
  const title = d.title ? `“${d.title}”` : 'um título';
  switch (event.type) {
    case 'recommend':
      return `${who} te indicou ${title}`;
    case 'review':
      return d.first
        ? `${who} assistiu ${title} e deu ${d.rating} de 5 🍿`
        : `${who} contou o que sentiu sobre ${title}`;
    case 'mood': {
      const mood = MOODS[d.mood];
      return mood ? `${who} está no clima ${mood[0]} ${mood[1]}` : `${who} mudou o humor`;
    }
    case 'nudge':
      return `${who} te cutucou: bora ver ${title}? 👀`;
    case 'session':
      return `${who} marcou uma sessão de ${title} para ${formatWhen(d.at, d.tz)}`;
    case 'session_ok':
      return `${who} topou a sessão de ${title} 🍿`;
    case 'session_cancel':
      return `${who} desmarcou a sessão de ${title}`;
    default:
      return `${who} mexeu na sala`;
  }
}

async function memberNames(sql, roomId) {
  const rows = await sql`SELECT id, name FROM members WHERE room_id = ${roomId}`;
  return Object.fromEntries(rows.map((m) => [m.id, m.name]));
}

const presentEvent = (e, names) => ({
  id: Number(e.id),
  type: e.type,
  movie_id: e.movie_id,
  text: eventText(e, names),
  created_at: e.created_at,
});

/** Grava um evento e avisa os aparelhos da outra pessoa (push), sem atrasar a resposta. */
async function logEvent(ctx, type, { movieId = null, data = {} } = {}) {
  const { sql, me } = ctx;
  await sql`
    INSERT INTO events (room_id, actor_id, movie_id, type, data)
    VALUES (${me.room_id}, ${me.id}, ${movieId}, ${type}, ${JSON.stringify(data)}::jsonb)`;
  ctx.waitUntil(notifyPartner(ctx).catch((err) => console.error('[push]', err)));
}

/* ------------------------------------------------------------------------ */
/* Web Push com VAPID (sem payload: o service worker busca o texto em /api/events) */
/* ------------------------------------------------------------------------ */
function b64urlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

let vapidCache = null;
async function loadVapid(env) {
  const publicKey = readEnv(env, 'VAPID_PUBLIC_KEY');
  const privateKey = readEnv(env, 'VAPID_PRIVATE_KEY');
  if (!publicKey || !privateKey) return null;
  if (vapidCache?.publicKey === publicKey) return vapidCache;

  const raw = b64urlDecode(publicKey);
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('VAPID_PUBLIC_KEY inválida (esperado ponto P-256 não comprimido).');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64urlEncode(raw.slice(1, 33)), y: b64urlEncode(raw.slice(33, 65)), d: privateKey, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  vapidCache = { publicKey, key, subject: readEnv(env, 'VAPID_SUBJECT') || 'mailto:cinecouple@example.com' };
  return vapidCache;
}

async function vapidAuthorization(vapid, endpoint) {
  const header = b64urlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(textEncoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: vapid.subject,
  })));
  const unsigned = `${header}.${claims}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, textEncoder.encode(unsigned));
  return `vapid t=${unsigned}.${b64urlEncode(new Uint8Array(signature))}, k=${vapid.publicKey}`;
}

async function notifyPartner({ env, sql, me }) {
  const vapid = await loadVapid(env);
  if (!vapid) return;
  const subs = await sql`
    SELECT s.id, s.endpoint
      FROM push_subscriptions s
      JOIN members m ON m.id = s.member_id
     WHERE m.room_id = ${me.room_id} AND m.id <> ${me.id}`;

  await Promise.all(subs.map(async (sub) => {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        TTL: '86400',
        Urgency: 'normal',
        Authorization: await vapidAuthorization(vapid, sub.endpoint),
        'Content-Length': '0',
      },
    }).catch(() => null);
    // 404/410: o aparelho cancelou a inscrição → limpa
    if (res && (res.status === 404 || res.status === 410)) {
      await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`;
    }
  }));
}

/* ------------------------------------------------------------------------ */
/* Sala                                                                     */
/* ------------------------------------------------------------------------ */
async function createRoom({ request, sql }) {
  const body = await readJson(request);
  const name = cleanName(body.name);
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = generateRoomCode();
    try {
      const [member] = await sql`
        WITH new_room AS (
          INSERT INTO rooms (code) VALUES (${code}) RETURNING id
        )
        INSERT INTO members (room_id, slot, name, token_hash)
        SELECT id, 1, ${name}, ${tokenHash} FROM new_room
        RETURNING id, slot, name, mood`;
      return json({ code, token, member }, 201);
    } catch (err) {
      if (err?.code === '23505') continue; // colisão de código: tenta outro
      throw err;
    }
  }
  throw new HttpError(503, 'Não consegui gerar um código livre agora. Tente de novo.');
}

async function joinRoom({ request, sql }) {
  const body = await readJson(request);
  const code = normalizeCode(body.code);
  if (!code) throw new HttpError(400, 'O código tem 6 letras e números. Confira e tente de novo.');
  const name = cleanName(body.name);
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);

  const rows = await sql`
    INSERT INTO members (room_id, slot, name, token_hash)
    SELECT id, 2, ${name}, ${tokenHash} FROM rooms WHERE code = ${code}
    ON CONFLICT (room_id, slot) DO NOTHING
    RETURNING id, slot, name, mood`;

  if (!rows.length) {
    const exists = await sql`SELECT 1 FROM rooms WHERE code = ${code}`;
    if (!exists.length) throw new HttpError(404, 'Nenhuma sala com esse código. Confira as 6 letras e números.');
    throw new HttpError(409, 'Essa sala já tem duas pessoas. Para usar outro aparelho, peça o link de acesso dentro da sala.');
  }
  return json({ code, token, member: rows[0] }, 201);
}

async function getRoom({ env, sql, me }) {
  const [members, movies, events] = await Promise.all([
    sql`
      SELECT id, slot, name, mood, mood_updated_at
        FROM members
       WHERE room_id = ${me.room_id}
       ORDER BY slot`,
    sql`
      SELECT mv.id, mv.ticket_no, mv.from_member_id, mv.to_member_id,
             mv.tmdb_id, mv.media_type, mv.title, mv.original_title, mv.release_year,
             mv.poster_path, mv.backdrop_path, mv.overview,
             mv.platform, mv.vibe, mv.dedication, mv.status, mv.created_at, mv.watched_at,
             mv.session_at, mv.session_by, mv.session_confirmed_at,
             COALESCE(
               json_agg(
                 json_build_object(
                   'member_id',  rv.member_id,
                   'reactions',  rv.reactions,
                   'rating',     rv.rating,
                   'message',    rv.message,
                   'created_at', rv.created_at,
                   'updated_at', rv.updated_at
                 ) ORDER BY rv.created_at
               ) FILTER (WHERE rv.id IS NOT NULL),
               '[]'::json
             ) AS reviews
        FROM movies mv
        LEFT JOIN reviews rv ON rv.movie_id = mv.id
       WHERE mv.room_id = ${me.room_id}
       GROUP BY mv.id
       ORDER BY mv.created_at DESC`,
    sql`
      SELECT id, actor_id, movie_id, type, data, created_at
        FROM events
       WHERE room_id = ${me.room_id} AND actor_id <> ${me.id}
       ORDER BY id DESC
       LIMIT ${FEED_SIZE}`,
  ]);

  const names = Object.fromEntries(members.map((m) => [m.id, m.name]));
  return json({
    room: { code: me.code },
    me: { id: me.id, slot: me.slot, name: me.name, last_seen_event_id: Number(me.last_seen_event_id) },
    members,
    movies,
    events: events.map((e) => presentEvent(e, names)),
    push: { public_key: readEnv(env, 'VAPID_PUBLIC_KEY') || null },
  });
}

/** Novidades da outra pessoa depois de um id (usado pelo service worker no push). */
async function getEvents({ url, sql, me }) {
  const after = Math.max(0, Number.parseInt(url.searchParams.get('after') ?? '0', 10) || 0);
  const rows = await sql`
    SELECT id, actor_id, movie_id, type, data, created_at
      FROM events
     WHERE room_id = ${me.room_id} AND actor_id <> ${me.id} AND id > ${after}
     ORDER BY id DESC
     LIMIT 10`;
  const names = await memberNames(sql, me.room_id);
  return json({ events: rows.map((e) => presentEvent(e, names)) });
}

async function markSeen({ request, sql, me }) {
  const body = await readJson(request);
  const id = Number(body.event_id);
  if (!Number.isSafeInteger(id) || id < 0) throw new HttpError(400, 'Evento inválido.');
  await sql`
    UPDATE members
       SET last_seen_event_id = GREATEST(
             last_seen_event_id,
             LEAST(${id}::bigint, (SELECT COALESCE(max(id), 0) FROM events WHERE room_id = ${me.room_id}))
           )
     WHERE id = ${me.id}`;
  return json({ ok: true });
}

async function updateMood(ctx) {
  const { request, sql, me } = ctx;
  const body = await readJson(request);
  const mood = body.mood === null ? null : String(body.mood ?? '');
  if (mood !== null && !(mood in MOODS)) throw new HttpError(400, 'Humor desconhecido.');

  const [member] = await sql`
    WITH previous AS (SELECT mood FROM members WHERE id = ${me.id})
    UPDATE members
       SET mood = ${mood}, mood_updated_at = now()
     WHERE id = ${me.id}
    RETURNING id, slot, name, mood, mood_updated_at, (SELECT mood FROM previous) AS previous_mood`;

  if (mood && member.previous_mood !== mood) await logEvent(ctx, 'mood', { data: { mood } });
  delete member.previous_mood;
  return json({ member });
}

/* ------------------------------------------------------------------------ */
/* TMDB (proxy: a chave nunca chega ao navegador)                           */
/* ------------------------------------------------------------------------ */
async function tmdbFetch(env, path, params = {}) {
  const key = readEnv(env, 'TMDB_API_KEY');
  if (!key) throw new HttpError(500, 'TMDB_API_KEY não configurada no Cloudflare Pages.');

  const url = new URL(TMDB_BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const headers = { accept: 'application/json' };
  // Token v4 ("API Read Access Token") é um JWT; a chave v3 tem 32 hex.
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);

  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new HttpError(504, 'O catálogo de filmes demorou para responder. Tente de novo.');
  }
  if (res.status === 401) throw new HttpError(502, 'A chave do TMDB foi recusada. Revise TMDB_API_KEY.');
  if (res.status === 404) throw new HttpError(404, 'Título não encontrado no TMDB.');
  if (res.status === 429) throw new HttpError(503, 'Muitas buscas seguidas. Espere alguns segundos.');
  if (!res.ok) throw new HttpError(502, 'O catálogo de filmes está indisponível agora.');
  return res.json();
}

function yearOf(date) {
  if (!date || !/^\d{4}/.test(date)) return null;
  const year = Number(date.slice(0, 4));
  return year >= 1870 && year <= 2200 ? year : null;
}

async function tmdbSearch({ url, env }) {
  const query = cleanText(url.searchParams.get('query'), { max: 80 });
  if ([...query].length < 2) return json({ results: [] });

  const data = await tmdbFetch(env, '/search/multi', {
    query,
    language: 'pt-BR',
    include_adult: 'false',
    page: '1',
  });

  const results = (data.results ?? [])
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .slice(0, 12)
    .map((r) => ({
      tmdb_id: r.id,
      media_type: r.media_type,
      title: r.title ?? r.name ?? 'Sem título',
      original_title: r.original_title ?? r.original_name ?? null,
      release_year: yearOf(r.release_date ?? r.first_air_date),
      poster_path: r.poster_path ?? null,
      overview: r.overview ?? '',
    }));

  return json({ results }, 200, { 'cache-control': 'private, max-age=300' });
}

/** Pôsteres em alta para o fundo da tela inicial (público, com cache de 6 h). */
async function tmdbTrending(ctx) {
  const { url, env } = ctx;
  const cache = globalThis.caches?.default;
  const cacheKey = new Request(new URL('/api/tmdb/trending?v=2', url).toString());
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) return hit;
  }
  const data = await tmdbFetch(env, '/trending/all/week', { language: 'pt-BR' });
  const posters = (data.results ?? [])
    .map((r) => r.poster_path)
    .filter((p) => typeof p === 'string' && /^\/[\w.-]+$/.test(p))
    .slice(0, 24);
  const res = json({ posters }, 200, { 'cache-control': 'public, max-age=21600' });
  if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()).catch(() => {}));
  return res;
}

function pickTrailer(videos) {
  const rank = (v) =>
    (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 10 : 20) +
    (v.iso_639_1 === 'pt' ? 0 : 4) +
    (v.official ? 0 : 1);
  const best = (videos ?? [])
    .filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key ?? ''))
    .sort((a, b) => rank(a) - rank(b))[0];
  return best ? { key: best.key, name: best.name ?? 'Trailer', dubbed: best.iso_639_1 === 'pt' } : null;
}

/** Busca dados canônicos de um título + trailer + provedores de streaming no Brasil. */
async function fetchTitle(env, mediaType, tmdbId) {
  if (mediaType !== 'movie' && mediaType !== 'tv') throw new HttpError(400, 'Tipo de mídia inválido.');
  const id = Number(tmdbId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'ID do TMDB inválido.');

  const d = await tmdbFetch(env, `/${mediaType}/${id}`, {
    language: 'pt-BR',
    append_to_response: 'watch/providers,videos',
    include_video_language: 'pt,en,null',
  });

  let overview = d.overview ?? '';
  if (!overview) {
    // Sem sinopse em português: usa a original em inglês
    const en = await tmdbFetch(env, `/${mediaType}/${id}`, { language: 'en-US' }).catch(() => null);
    overview = en?.overview ?? '';
  }

  const br = d['watch/providers']?.results?.BR ?? {};
  const providers = [...new Set([...(br.flatrate ?? []), ...(br.free ?? []), ...(br.ads ?? [])]
    .map((p) => p.provider_name))];

  return {
    tmdb_id: d.id,
    media_type: mediaType,
    title: (d.title ?? d.name ?? 'Sem título').slice(0, 300),
    original_title: (d.original_title ?? d.original_name ?? null)?.slice(0, 300) ?? null,
    release_year: yearOf(d.release_date ?? d.first_air_date),
    poster_path: d.poster_path ?? null,
    backdrop_path: d.backdrop_path ?? null,
    overview,
    genres: (d.genres ?? []).map((g) => g.name).slice(0, 3),
    runtime: d.runtime ?? d.episode_run_time?.[0] ?? null,
    seasons: d.number_of_seasons ?? null,
    providers,
    trailer: pickTrailer(d.videos?.results),
  };
}

async function tmdbDetails({ url, env }) {
  const title = await fetchTitle(env, url.searchParams.get('type'), url.searchParams.get('id'));
  return json({ title }, 200, { 'cache-control': 'private, max-age=3600' });
}

/* ------------------------------------------------------------------------ */
/* Indicações e reviews                                                      */
/* ------------------------------------------------------------------------ */
async function createMovie(ctx) {
  const { request, env, sql, me } = ctx;
  const body = await readJson(request);

  const vibe = String(body.vibe ?? '');
  if (!VIBES.includes(vibe)) throw new HttpError(400, 'Escolha a vibe da indicação.');
  const dedication = cleanText(body.dedication, { max: 500, multiline: true });
  if (!dedication) throw new HttpError(400, 'Escreva a dedicatória: por que você escolheu isso?');
  const platform = cleanText(body.platform, { max: 40 }) || null;

  const [partner] = await sql`
    SELECT id, name FROM members WHERE room_id = ${me.room_id} AND id <> ${me.id} LIMIT 1`;
  if (!partner) throw new HttpError(409, `Sua dupla ainda não entrou. Mande o código ${me.code} para ela.`);

  // Dados do título vêm do TMDB, não do navegador
  const t = await fetchTitle(env, body.media_type, body.tmdb_id);

  const rows = await sql`
    WITH dup AS (
      SELECT 1 FROM movies
       WHERE room_id = ${me.room_id} AND to_member_id = ${partner.id}
         AND media_type = ${t.media_type} AND tmdb_id = ${t.tmdb_id}
    ),
    seq AS (
      UPDATE rooms SET ticket_seq = ticket_seq + 1
       WHERE id = ${me.room_id} AND NOT EXISTS (SELECT 1 FROM dup)
      RETURNING ticket_seq
    )
    INSERT INTO movies (
      room_id, ticket_no, from_member_id, to_member_id,
      tmdb_id, media_type, title, original_title, release_year,
      poster_path, backdrop_path, overview,
      platform, vibe, dedication
    )
    SELECT ${me.room_id}, seq.ticket_seq, ${me.id}, ${partner.id},
           ${t.tmdb_id}, ${t.media_type}, ${t.title}, ${t.original_title}, ${t.release_year},
           ${t.poster_path}, ${t.backdrop_path}, ${t.overview},
           ${platform}, ${vibe}, ${dedication}
      FROM seq
    ON CONFLICT (room_id, to_member_id, media_type, tmdb_id) DO NOTHING
    RETURNING id, ticket_no, title`;

  if (!rows.length) throw new HttpError(409, `${partner.name} já recebeu esse título de você.`);
  await logEvent(ctx, 'recommend', { movieId: rows[0].id, data: { title: rows[0].title } });
  return json({ movie: rows[0], to: partner.name }, 201);
}

async function deleteMovie({ params, sql, me }) {
  const id = requireUuid(params.id);
  const rows = await sql`
    DELETE FROM movies
     WHERE id = ${id} AND room_id = ${me.room_id}
       AND from_member_id = ${me.id} AND status = 'to_watch'
    RETURNING id`;
  if (!rows.length) throw new HttpError(404, 'Só dá para retirar indicações suas que ainda não foram assistidas.');
  return json({ ok: true });
}

async function saveReview(ctx) {
  const { request, params, sql, me } = ctx;
  const id = requireUuid(params.id);
  const body = await readJson(request);

  const reactions = Array.isArray(body.reactions) ? [...new Set(body.reactions.map(String))] : [];
  if (reactions.length > 3) throw new HttpError(400, 'Escolha no máximo 3 reações.');
  if (reactions.some((r) => !REACTIONS.includes(r))) throw new HttpError(400, 'Reação desconhecida.');

  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpError(400, 'Dê uma nota de 1 a 5 baldes de pipoca.');
  }
  const message = cleanText(body.message, { max: 1000, multiline: true }) || null;

  const rows = await sql`
    WITH target AS (
      SELECT id, room_id, status AS previous_status
        FROM movies WHERE id = ${id} AND room_id = ${me.room_id}
    ),
    saved AS (
      INSERT INTO reviews (movie_id, room_id, member_id, reactions, rating, message)
      SELECT id, room_id, ${me.id}, ${reactions}::text[], ${rating}, ${message} FROM target
      ON CONFLICT (movie_id, member_id) DO UPDATE
         SET reactions  = EXCLUDED.reactions,
             rating     = EXCLUDED.rating,
             message    = EXCLUDED.message,
             updated_at = now()
      RETURNING movie_id, (xmax = 0) AS inserted
    )
    UPDATE movies
       SET status = 'watched', watched_at = COALESCE(watched_at, now())
     WHERE id IN (SELECT movie_id FROM saved)
    RETURNING id, title, status, watched_at,
              (SELECT previous_status FROM target) AS previous_status,
              (SELECT inserted FROM saved) AS inserted`;

  if (!rows.length) throw new HttpError(404, 'Título não encontrado nesta sala.');
  const movie = rows[0];
  if (movie.inserted) {
    await logEvent(ctx, 'review', {
      movieId: movie.id,
      data: { title: movie.title, rating, first: movie.previous_status === 'to_watch' },
    });
  }
  return json({ movie: { id: movie.id, status: movie.status, watched_at: movie.watched_at } });
}

/* ------------------------------------------------------------------------ */
/* Cutucar e sessões marcadas                                                */
/* ------------------------------------------------------------------------ */
async function nudge(ctx) {
  const { params, sql, me } = ctx;
  const id = requireUuid(params.id);
  const [movie] = await sql`
    SELECT id, title FROM movies
     WHERE id = ${id} AND room_id = ${me.room_id}
       AND from_member_id = ${me.id} AND status = 'to_watch'`;
  if (!movie) throw new HttpError(404, 'Só dá para cutucar em indicações suas que ainda estão na fila.');

  const recent = await sql`
    SELECT 1 FROM events
     WHERE movie_id = ${id} AND type = 'nudge'
       AND created_at > now() - make_interval(hours => ${NUDGE_COOLDOWN_HOURS})
     LIMIT 1`;
  if (recent.length) throw new HttpError(429, 'Você já cutucou por esse título hoje. Dá um tempo e tenta amanhã.');

  await logEvent(ctx, 'nudge', { movieId: id, data: { title: movie.title } });
  return json({ ok: true });
}

async function setSession(ctx) {
  const { request, params, sql, me } = ctx;
  const id = requireUuid(params.id);
  const body = await readJson(request);

  const at = new Date(String(body.at ?? ''));
  if (Number.isNaN(at.getTime())) throw new HttpError(400, 'Escolha dia e horário da sessão.');
  const now = Date.now();
  if (at.getTime() < now - 5 * 60_000) throw new HttpError(400, 'Escolha um horário que ainda não passou.');
  if (at.getTime() > now + 366 * 86_400_000) throw new HttpError(400, 'Escolha uma data dentro dos próximos 12 meses.');
  const tz = validTimeZone(String(body.tz ?? ''));

  const [movie] = await sql`
    UPDATE movies
       SET session_at = ${at.toISOString()}, session_by = ${me.id}, session_confirmed_at = NULL
     WHERE id = ${id} AND room_id = ${me.room_id} AND status = 'to_watch'
    RETURNING id, title, session_at`;
  if (!movie) throw new HttpError(404, 'Só dá para marcar sessão de títulos que ainda estão na fila.');

  await logEvent(ctx, 'session', { movieId: id, data: { title: movie.title, at: at.toISOString(), tz } });
  return json({ movie });
}

async function confirmSession(ctx) {
  const { params, sql, me } = ctx;
  const id = requireUuid(params.id);
  const [movie] = await sql`
    UPDATE movies SET session_confirmed_at = now()
     WHERE id = ${id} AND room_id = ${me.room_id}
       AND session_at IS NOT NULL AND session_by <> ${me.id} AND session_confirmed_at IS NULL
    RETURNING id, title`;
  if (!movie) throw new HttpError(409, 'Não há sessão esperando sua confirmação.');
  await logEvent(ctx, 'session_ok', { movieId: id, data: { title: movie.title } });
  return json({ ok: true });
}

async function cancelSession(ctx) {
  const { params, sql, me } = ctx;
  const id = requireUuid(params.id);
  const [movie] = await sql`
    UPDATE movies SET session_at = NULL, session_by = NULL, session_confirmed_at = NULL
     WHERE id = ${id} AND room_id = ${me.room_id} AND session_at IS NOT NULL
    RETURNING id, title`;
  if (!movie) throw new HttpError(404, 'Não há sessão marcada para esse título.');
  await logEvent(ctx, 'session_cancel', { movieId: id, data: { title: movie.title } });
  return json({ ok: true });
}

/* ------------------------------------------------------------------------ */
/* Inscrição de notificações                                                 */
/* ------------------------------------------------------------------------ */
function readSubscription(body) {
  const endpoint = String(body.endpoint ?? '');
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'Inscrição de notificação inválida.');
  }
  if (parsed.protocol !== 'https:' || endpoint.length > 1000) throw new HttpError(400, 'Inscrição de notificação inválida.');
  return endpoint;
}

async function subscribePush({ request, env, sql, me }) {
  if (!readEnv(env, 'VAPID_PUBLIC_KEY')) throw new HttpError(501, 'As notificações ainda não foram configuradas neste servidor.');
  const body = await readJson(request);
  const endpoint = readSubscription(body);
  const p256dh = String(body.keys?.p256dh ?? '');
  const auth = String(body.keys?.auth ?? '');
  if (!/^[\w-]{20,200}$/.test(p256dh) || !/^[\w-]{8,100}$/.test(auth)) {
    throw new HttpError(400, 'Inscrição de notificação inválida.');
  }
  await sql`
    INSERT INTO push_subscriptions (member_id, endpoint, p256dh, auth)
    VALUES (${me.id}, ${endpoint}, ${p256dh}, ${auth})
    ON CONFLICT (endpoint) DO UPDATE
       SET member_id = EXCLUDED.member_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`;
  return json({ ok: true }, 201);
}

async function unsubscribePush({ request, sql, me }) {
  const body = await readJson(request);
  const endpoint = readSubscription(body);
  await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND member_id = ${me.id}`;
  return json({ ok: true });
}
