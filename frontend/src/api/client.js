const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');

const TOKEN_STORAGE_KEY = 'fsb_auth_token';
const USER_STORAGE_KEY = 'fsb_auth_user';
const IDEMPOTENCY_PREFIX = 'fsb_hold_idem_';

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function getAuthToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function getStoredUser() {
  const raw = localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setAuthSession(token, user) {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
}

function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Returns a persistent idempotency key for a given hold ID so retries of
 * the confirm request always send the exact same Idempotency-Key.
 */
export function getHoldIdempotencyKey(holdId) {
  const storageKey = `${IDEMPOTENCY_PREFIX}${holdId}`;
  let existing = localStorage.getItem(storageKey);
  if (!existing) {
    existing = generateUuid();
    localStorage.setItem(storageKey, existing);
  }
  return existing;
}

export function clearHoldIdempotencyKey(holdId) {
  localStorage.removeItem(`${IDEMPOTENCY_PREFIX}${holdId}`);
}

async function apiFetch(path, { method = 'GET', body = null, headers = {}, auth = true } = {}) {
  const reqHeaders = { ...headers };

  if (auth) {
    const token = getAuthToken();
    if (token) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }
  }

  if (body !== null) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || 'Unexpected server response.' };
  }

  if (!response.ok) {
    if (response.status === 401 && auth) {
      clearAuthSession();
      window.dispatchEvent(new Event('fsb:unauthorized'));
    }
    throw new ApiError(
      data?.error || `Request failed with status ${response.status}`,
      response.status,
      data
    );
  }

  return data;
}

export const api = {
  signup(payload) {
    return apiFetch('/api/auth/signup', { method: 'POST', body: payload, auth: false });
  },
  login(payload) {
    return apiFetch('/api/auth/login', { method: 'POST', body: payload, auth: false });
  },
  getEvents(params = {}) {
    const query = new URLSearchParams();
    if (params.search) query.set('search', params.search);
    if (params.city && params.city !== 'All') query.set('city', params.city);
    if (params.category && params.category !== 'All') query.set('category', params.category);
    const qs = query.toString();
    return apiFetch(`/api/events${qs ? `?${qs}` : ''}`);
  },
  createEvent(payload) {
    return apiFetch('/api/events', { method: 'POST', body: payload });
  },
  createHold(eventId, seatsCount) {
    return apiFetch('/api/holds', {
      method: 'POST',
      body: { event_id: eventId, seats_count: seatsCount },
    });
  },
  confirmHold(holdId, explicitKey = null) {
    const idempotencyKey = explicitKey || getHoldIdempotencyKey(holdId);
    return apiFetch(`/api/holds/${holdId}/confirm`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { idempotency_key: idempotencyKey },
    });
  },
  cancelHold(holdId) {
    return apiFetch(`/api/holds/${holdId}/cancel`, { method: 'POST' });
  },
  getMyBookings() {
    return apiFetch('/api/my-bookings');
  },
  cancelBooking(bookingId) {
    return apiFetch(`/api/bookings/${bookingId}/cancel`, { method: 'POST' });
  },
};
