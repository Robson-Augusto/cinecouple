import { SESSION_KEY } from './config.js';

// Cópia em memória para quando o localStorage estiver bloqueado (aba anônima restrita etc.)
let memoryCopy = null;

export function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s?.code && s?.token) return s;
    }
  } catch {
    /* storage indisponível */
  }
  return memoryCopy;
}

export function saveSession(session) {
  memoryCopy = session;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* fica só em memória nesta aba */
  }
}

export function clearSession() {
  memoryCopy = null;
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* nada a limpar */
  }
}

/**
 * Link de acesso pessoal: /#acesso=CODIGO.TOKEN
 * Serve para abrir a mesma pessoa em outro aparelho. O hash nunca vai ao servidor.
 */
export function consumeAccessLink() {
  const match = location.hash.match(/^#acesso=([A-Za-z0-9]{6})\.([a-fA-F0-9]{64})$/);
  if (!match) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return { code: match[1].toUpperCase(), token: match[2].toLowerCase() };
}

export const buildAccessLink = (s) => `${location.origin}/#acesso=${s.code}.${s.token}`;
export const buildInviteLink = (code) => `${location.origin}/?sala=${code}`;

/** Código vindo de um convite (?sala=ABC234), para pré-preencher a tela de entrada. */
export function readInviteCode() {
  const code = new URLSearchParams(location.search).get('sala');
  return code ? code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) : '';
}
