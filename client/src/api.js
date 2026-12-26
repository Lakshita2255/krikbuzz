const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_SCORE_KEY = 'krikbuzz_offline_scoreboard';
const CACHE_BALLS_KEY = 'krikbuzz_offline_balls';

export function getSavedSession() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (!token || !rawUser) return null;
    return { token, user: JSON.parse(rawUser) };
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function saveOfflineSnapshot(scoreboard, balls) {
  try {
    if (scoreboard) localStorage.setItem(CACHE_SCORE_KEY, JSON.stringify(scoreboard));
    if (balls) localStorage.setItem(CACHE_BALLS_KEY, JSON.stringify(balls.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot() {
  try {
    const sb = localStorage.getItem(CACHE_SCORE_KEY);
    const balls = localStorage.getItem(CACHE_BALLS_KEY);
    return {
      scoreboard: sb ? JSON.parse(sb) : null,
      balls: balls ? JSON.parse(balls) : [],
    };
  } catch {
    return { scoreboard: null, balls: [] };
  }
}

export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function buildWsUrl(matchId, sinceSeq) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ matchId });
  if (typeof sinceSeq === 'number' && sinceSeq > 0) {
    params.set('since', String(sinceSeq));
  }
  return `${proto}//${window.location.host}/ws?${params.toString()}`;
}
