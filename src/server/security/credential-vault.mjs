import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const ENVELOPE_VERSION = 1;
const NONCE_BYTES = 12;
const KEY_BYTES = 32;

function assertIdentifier(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value)) {
    throw new TypeError(`${label} must be a bounded internal identifier`);
  }
  return value;
}

function assertKey(key) {
  if (!(key instanceof Uint8Array) || key.byteLength !== KEY_BYTES) {
    throw new TypeError('Credential encryption key must be exactly 32 bytes');
  }
  return Buffer.from(key);
}

function assertEnvelope(envelope) {
  if (!envelope || envelope.v !== ENVELOPE_VERSION || envelope.alg !== ALGORITHM) {
    throw new Error('Unsupported sealed credential envelope');
  }
  assertIdentifier(envelope.accountId, 'Account ID');
  assertIdentifier(envelope.provider, 'Provider type');
  for (const field of ['nonce', 'ciphertext', 'tag']) {
    if (typeof envelope[field] !== 'string' || envelope[field].length === 0) {
      throw new Error('Incomplete sealed credential envelope');
    }
  }
  return envelope;
}

function associatedData(accountId, provider) {
  return Buffer.from(`${ENVELOPE_VERSION}:${accountId}:${provider}`, 'utf8');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sealCredentials({ key, accountId, provider, credentials }) {
  const boundedAccountId = assertIdentifier(accountId, 'Account ID');
  const boundedProvider = assertIdentifier(provider, 'Provider type');
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new TypeError('Credentials must be a server-side object');
  }
  const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8');
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce);
  cipher.setAAD(associatedData(boundedAccountId, boundedProvider));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    v: ENVELOPE_VERSION,
    alg: ALGORITHM,
    accountId: boundedAccountId,
    provider: boundedProvider,
    nonce: nonce.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url')
  };
}

function openCredentials({ key, accountId, provider, envelope }) {
  const boundedAccountId = assertIdentifier(accountId, 'Account ID');
  const boundedProvider = assertIdentifier(provider, 'Provider type');
  if (!envelope || envelope.provider !== boundedProvider) throw new Error('Sealed credentials not available for this account');
  assertEnvelope(envelope);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(envelope.nonce, 'base64url'));
    decipher.setAAD(associatedData(boundedAccountId, boundedProvider));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
      decipher.final()
    ]);
    return JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new Error('Unable to open sealed credentials');
  }
}

export class MemorySealedCredentialStore {
  #records = new Map();

  put(accountId, envelope) {
    assertIdentifier(accountId, 'Account ID');
    assertEnvelope(envelope);
    if (envelope.accountId !== accountId) throw new Error('Credential account binding mismatch');
    this.#records.set(accountId, clone(envelope));
  }

  get(accountId) {
    const envelope = this.#records.get(accountId);
    return envelope ? clone(envelope) : null;
  }

  delete(accountId) {
    return this.#records.delete(accountId);
  }

  snapshot() {
    return clone(Object.fromEntries(this.#records.entries()));
  }
}

export class JsonFileSealedCredentialStore {
  #filePath;

  constructor({ filePath } = {}) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
      throw new TypeError('Credential store path must be absolute');
    }
    this.#filePath = filePath;
  }

  #readRecords() {
    if (!fs.existsSync(this.#filePath)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid credential store');
      for (const [accountId, envelope] of Object.entries(parsed)) {
        assertIdentifier(accountId, 'Account ID');
        assertEnvelope(envelope);
        if (envelope.accountId !== accountId) throw new Error('Credential account binding mismatch');
      }
      return parsed;
    } catch {
      throw new Error('Unable to read sealed credential store');
    }
  }

  #writeRecords(records) {
    const directory = path.dirname(this.#filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporaryPath = `${this.#filePath}.tmp-${randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(records)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporaryPath, this.#filePath);
      fs.chmodSync(this.#filePath, 0o600);
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  put(accountId, envelope) {
    assertIdentifier(accountId, 'Account ID');
    assertEnvelope(envelope);
    if (envelope.accountId !== accountId) throw new Error('Credential account binding mismatch');
    const records = this.#readRecords();
    records[accountId] = clone(envelope);
    this.#writeRecords(records);
  }

  get(accountId) {
    const envelope = this.#readRecords()[accountId];
    return envelope ? clone(envelope) : null;
  }

  delete(accountId) {
    const records = this.#readRecords();
    if (!Object.hasOwn(records, accountId)) return false;
    delete records[accountId];
    this.#writeRecords(records);
    return true;
  }

  snapshot() {
    return clone(this.#readRecords());
  }
}

export class CredentialVault {
  #key;
  #store;

  constructor({ key, store = new MemorySealedCredentialStore() } = {}) {
    this.#key = assertKey(key);
    if (!store || typeof store.put !== 'function' || typeof store.get !== 'function' || typeof store.delete !== 'function') {
      throw new TypeError('Credential store must implement put, get and delete');
    }
    this.#store = store;
  }

  save({ accountId, provider, credentials } = {}) {
    const envelope = sealCredentials({ key: this.#key, accountId, provider, credentials });
    this.#store.put(envelope.accountId, envelope);
    return Object.freeze({ accountId: envelope.accountId, provider: envelope.provider, version: ENVELOPE_VERSION });
  }

  read({ accountId, provider } = {}) {
    const boundedAccountId = assertIdentifier(accountId, 'Account ID');
    return openCredentials({ key: this.#key, accountId: boundedAccountId, provider, envelope: this.#store.get(boundedAccountId) });
  }

  delete({ accountId } = {}) {
    return this.#store.delete(accountId);
  }

  getSealedRecord(accountId) {
    return this.#store.get(accountId);
  }
}

export class AsyncCredentialVault {
  #key;
  #store;

  constructor({ key, store } = {}) {
    this.#key = assertKey(key);
    if (!store || typeof store.put !== 'function' || typeof store.get !== 'function' || typeof store.delete !== 'function') {
      throw new TypeError('Async credential store must implement put, get and delete');
    }
    this.#store = store;
  }

  async save({ accountId, provider, credentials } = {}) {
    const envelope = sealCredentials({ key: this.#key, accountId, provider, credentials });
    await this.#store.put(envelope.accountId, envelope);
    return Object.freeze({ accountId: envelope.accountId, provider: envelope.provider, version: ENVELOPE_VERSION });
  }

  async read({ accountId, provider } = {}) {
    const boundedAccountId = assertIdentifier(accountId, 'Account ID');
    const envelope = await this.#store.get(boundedAccountId);
    return openCredentials({ key: this.#key, accountId: boundedAccountId, provider, envelope });
  }

  async delete({ accountId } = {}) {
    return this.#store.delete(assertIdentifier(accountId, 'Account ID'));
  }

  async getSealedRecord(accountId) {
    return this.#store.get(assertIdentifier(accountId, 'Account ID'));
  }
}
