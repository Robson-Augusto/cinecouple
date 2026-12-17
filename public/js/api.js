import { loadSession } from './session.js';

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let unauthorizedHandler = () => {};
/** Chamado quando a API responde 401 numa rota autenticada (sessão inválida). */
export const onUnauthorized = (fn) => {
  unauthorizedHandler = fn;
};

async function request(path, { method = 'GET', body, signal, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const session = loadSession();
    if (session) {
      headers['X-Room-Code'] = session.code;
      headers['X-Member-Token'] = session.token;
    }
  }

  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Sem conexão com o servidor. Confira sua internet e tente de novo.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && auth) unauthorizedHandler();
    throw new ApiError(data.error || `Erro ${res.status} no servidor.`, res.status);
  }
  return data;
}

const movie = (id, rest = '') => `movies/${encodeURIComponent(id)}${rest}`;

export const api = {
  createRoom: (name) => request('rooms', { method: 'POST', body: { name }, auth: false }),
  joinRoom: (code, name) => request('rooms/join', { method: 'POST', body: { code, name }, auth: false }),
  trending: () => request('tmdb/trending', { auth: false }),
  roomState: () => request('room'),
  markSeen: (eventId) => request('me/seen', { method: 'POST', body: { event_id: eventId } }),
  setMood: (mood) => request('me/mood', { method: 'PATCH', body: { mood } }),
  searchTitles: (query, signal) => request(`tmdb?query=${encodeURIComponent(query)}`, { signal }),
  titleDetails: (type, id, signal) =>
    request(`tmdb/details?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`, { signal }),
  recommend: (payload) => request('movies', { method: 'POST', body: payload }),
  removeMovie: (id) => request(movie(id), { method: 'DELETE' }),
  saveReview: (id, payload) => request(movie(id, '/reviews'), { method: 'POST', body: payload }),
  nudge: (id) => request(movie(id, '/nudge'), { method: 'POST' }),
  setSession: (id, at, tz) => request(movie(id, '/session'), { method: 'PUT', body: { at, tz } }),
  confirmSession: (id) => request(movie(id, '/session/confirm'), { method: 'POST' }),
  cancelSession: (id) => request(movie(id, '/session'), { method: 'DELETE' }),
  subscribePush: (subscription) => request('push', { method: 'POST', body: subscription }),
  unsubscribePush: (endpoint) => request('push', { method: 'DELETE', body: { endpoint } }),
};
