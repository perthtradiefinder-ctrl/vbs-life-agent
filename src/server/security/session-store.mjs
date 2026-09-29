import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE_NAME = 'vbs_session';
const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_SECRET_BYTES = 32;

function toSecretBuffer(secret) {
  if (typeof secret === 'string') return Buffer.from(secret, 'utf8');
  if (secret instanceof Uint8Array) return Buffer.from(secret);
  throw new TypeError('Session signing secret must be text or bytes');
}

function assertSessionSecret(secret) {
  const buffer = toSecretBuffer(secret);
  if (buffer.length < MIN_SECRET_BYTES) {
    throw new Error('Session signing secret is too short');
  }
  return buffer;
}

function assertUserId(userId) {
  if (typeof userId !== 'string' || userId.length < 1 || userId.length > 160) {
    throw new TypeError('Authenticated user ID is required');
  }
  return userId;
}

function signSessionId(sessionId, secret) {
  return createHmac('sha256', secret).update(sessionId).digest('base64url');
}

function safeEqualText(left, right) {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function tokenParts(token) {
  if (typeof token !== 'string') return null;
  const separator = token.lastIndexOf('.');
  if (separator < 1 || separator === token.length - 1) return null;
  return { sessionId: token.slice(0, separator), signature: token.slice(separator + 1) };
}

function assertTtl(ttlMs) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_TTL_MS) {
    throw new RangeError('Session TTL is outside the allowed range');
  }
  return ttlMs;
}

export function serializeSessionCookie(token, { maxAgeSeconds, secure = true, path = '/', sameSite = 'Lax' } = {}) {
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) || !Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1) {
    throw new TypeError('Session cookie token and positive max age are required');
  }
  if (!path.startsWith('/')) throw new TypeError('Session cookie path must be absolute');
  if (!['Strict', 'Lax', 'None'].includes(sameSite)) throw new TypeError('Unsupported SameSite policy');
  const secureFlag = secure ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${token}; Max-Age=${maxAgeSeconds}; Path=${path}; HttpOnly; SameSite=${sameSite}${secureFlag}`;
}

export function readSessionCookie(cookieHeader) {
  if (typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const [name, ...valueParts] = part.trim().split('=');
    if (name === SESSION_COOKIE_NAME && valueParts.length > 0) return valueParts.join('=');
  }
  return null;
}

export class SessionStore {
  #secret;
  #ttlMs;
  #clock;
  #idFactory;
  #secureCookie;
  #sessions = new Map();

  constructor({ secret, ttlMs = DEFAULT_TTL_MS, clock = () => Date.now(), idFactory = () => randomBytes(32).toString('base64url'), secureCookie = true } = {}) {
    this.#secret = assertSessionSecret(secret);
    this.#ttlMs = assertTtl(ttlMs);
    if (typeof clock !== 'function' || typeof idFactory !== 'function') {
      throw new TypeError('Session clock and ID factory must be functions');
    }
    this.#clock = clock;
    this.#idFactory = idFactory;
    this.#secureCookie = secureCookie;
  }

  create({ userId } = {}) {
    const authenticatedUserId = assertUserId(userId);
    const sessionId = this.#idFactory();
    if (typeof sessionId !== 'string' || sessionId.length < 20 || sessionId.includes('.')) {
      throw new Error('Session ID factory returned an unsafe ID');
    }
    const createdAt = this.#clock();
    const expiresAt = createdAt + this.#ttlMs;
    this.#sessions.set(sessionId, Object.freeze({ userId: authenticatedUserId, createdAt, expiresAt }));
    const token = `${sessionId}.${signSessionId(sessionId, this.#secret)}`;
    return Object.freeze({
      token,
      cookie: serializeSessionCookie(token, {
        maxAgeSeconds: Math.max(1, Math.floor(this.#ttlMs / 1000)),
        secure: this.#secureCookie
      }),
      expiresAt
    });
  }

  read(token) {
    const parts = tokenParts(token);
    if (!parts || !safeEqualText(parts.signature, signSessionId(parts.sessionId, this.#secret))) return null;
    const record = this.#sessions.get(parts.sessionId);
    if (!record) return null;
    if (record.expiresAt <= this.#clock()) {
      this.#sessions.delete(parts.sessionId);
      return null;
    }
    return record;
  }

  readFromCookie(cookieHeader) {
    return this.read(readSessionCookie(cookieHeader));
  }

  revoke(token) {
    const parts = tokenParts(token);
    if (!parts || !safeEqualText(parts.signature, signSessionId(parts.sessionId, this.#secret))) return false;
    return this.#sessions.delete(parts.sessionId);
  }

  rotate(token) {
    const current = this.read(token);
    if (!current) return null;
    this.revoke(token);
    return this.create({ userId: current.userId });
  }

  get size() {
    return this.#sessions.size;
  }
}

export class AsyncSessionStore {
  #secret;
  #ttlMs;
  #clock;
  #idFactory;
  #secureCookie;
  #store;

  constructor({
    secret,
    store,
    ttlMs = DEFAULT_TTL_MS,
    clock = () => Date.now(),
    idFactory = () => randomBytes(32).toString('base64url'),
    secureCookie = true
  } = {}) {
    this.#secret = assertSessionSecret(secret);
    this.#ttlMs = assertTtl(ttlMs);
    if (!store || typeof store.put !== 'function' || typeof store.get !== 'function' || typeof store.delete !== 'function') {
      throw new TypeError('Async session store must implement put, get and delete');
    }
    if (typeof clock !== 'function' || typeof idFactory !== 'function') {
      throw new TypeError('Session clock and ID factory must be functions');
    }
    this.#store = store;
    this.#clock = clock;
    this.#idFactory = idFactory;
    this.#secureCookie = secureCookie;
  }

  async create({ userId } = {}) {
    const authenticatedUserId = assertUserId(userId);
    const sessionId = this.#idFactory();
    if (typeof sessionId !== 'string' || sessionId.length < 20 || sessionId.includes('.')) {
      throw new Error('Session ID factory returned an unsafe ID');
    }
    const createdAt = this.#clock();
    const expiresAt = createdAt + this.#ttlMs;
    await this.#store.put(sessionId, Object.freeze({ userId: authenticatedUserId, createdAt, expiresAt }));
    const token = `${sessionId}.${signSessionId(sessionId, this.#secret)}`;
    return Object.freeze({
      token,
      cookie: serializeSessionCookie(token, {
        maxAgeSeconds: Math.max(1, Math.floor(this.#ttlMs / 1000)),
        secure: this.#secureCookie
      }),
      expiresAt
    });
  }

  async read(token) {
    const parts = tokenParts(token);
    if (!parts || !safeEqualText(parts.signature, signSessionId(parts.sessionId, this.#secret))) return null;
    const record = await this.#store.get(parts.sessionId);
    if (!record || typeof record.userId !== 'string' || !Number.isSafeInteger(record.expiresAt)) return null;
    if (record.expiresAt <= this.#clock()) {
      await this.#store.delete(parts.sessionId);
      return null;
    }
    return record;
  }

  readFromCookie(cookieHeader) {
    return this.read(readSessionCookie(cookieHeader));
  }

  async revoke(token) {
    const parts = tokenParts(token);
    if (!parts || !safeEqualText(parts.signature, signSessionId(parts.sessionId, this.#secret))) return false;
    await this.#store.delete(parts.sessionId);
    return true;
  }

  revokeFromCookie(cookieHeader) {
    return this.revoke(readSessionCookie(cookieHeader));
  }

  async rotate(token) {
    const current = await this.read(token);
    if (!current) return null;
    await this.revoke(token);
    return this.create({ userId: current.userId });
  }
}
