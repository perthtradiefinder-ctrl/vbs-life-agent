import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  AsyncCredentialVault,
  CredentialVault,
  JsonFileSealedCredentialStore,
  MemorySealedCredentialStore
} from '../src/server/security/credential-vault.mjs';
import { loadServerSecurityConfig } from '../src/server/security/config.mjs';
import {
  AsyncSessionStore,
  SESSION_COOKIE_NAME,
  SessionStore
} from '../src/server/security/session-store.mjs';

class MemoryAsyncRecordStore {
  records = new Map();

  async put(key, value) { this.records.set(key, JSON.parse(JSON.stringify(value))); }
  async get(key) { return this.records.has(key) ? JSON.parse(JSON.stringify(this.records.get(key))) : null; }
  async delete(key) { return this.records.delete(key); }
}

function testSessions() {
  let now = 1_000_000;
  let sequence = 0;
  const sessions = new SessionStore({
    secret: randomBytes(32),
    ttlMs: 2_000,
    clock: () => now,
    idFactory: () => `synthetic-session-id-${++sequence}`
  });

  const created = sessions.create({ userId: 'synthetic-user' });
  assert.match(created.cookie, new RegExp(`${SESSION_COOKIE_NAME}=`));
  assert.match(created.cookie, /HttpOnly/);
  assert.match(created.cookie, /Secure/);
  assert.match(created.cookie, /SameSite=Lax/);
  assert.doesNotMatch(created.token, /synthetic-user/);
  assert.equal(sessions.read(created.token).userId, 'synthetic-user');
  assert.equal(sessions.readFromCookie(`theme=light; ${created.cookie}; other=value`).userId, 'synthetic-user');
  assert.equal(sessions.read(`${created.token}tampered`), null);

  now += 2_001;
  assert.equal(sessions.read(created.token), null);

  const second = sessions.create({ userId: 'synthetic-user' });
  const rotated = sessions.rotate(second.token);
  assert.ok(rotated);
  assert.equal(sessions.read(second.token), null);
  assert.equal(sessions.read(rotated.token).userId, 'synthetic-user');
  assert.equal(sessions.revoke(rotated.token), true);
  assert.equal(sessions.read(rotated.token), null);
}

function testVaultWithStore(store) {
  const key = randomBytes(32);
  const vault = new CredentialVault({ key, store });
  const credentials = {
    login: 'synthetic-login',
    accessToken: 'synthetic-access-value',
    refreshToken: 'synthetic-refresh-value'
  };

  vault.save({ accountId: 'account-synthetic', provider: 'generic_imap_smtp', credentials });
  const sealed = vault.getSealedRecord('account-synthetic');
  assert.equal(sealed.alg, 'aes-256-gcm');
  assert.notEqual(JSON.stringify(sealed).includes('synthetic-access-value'), true);
  assert.deepEqual(vault.read({ accountId: 'account-synthetic', provider: 'generic_imap_smtp' }), credentials);
  assert.throws(() => vault.read({ accountId: 'account-synthetic', provider: 'gmail' }), /not available/);
  assert.throws(
    () => new CredentialVault({ key: randomBytes(32), store }).read({ accountId: 'account-synthetic', provider: 'generic_imap_smtp' }),
    /Unable to open sealed credentials/
  );
}

function testFileStore() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'life-agent-security-'));
  const filePath = path.join(directory, 'sealed-credentials.json');
  try {
    const store = new JsonFileSealedCredentialStore({ filePath });
    testVaultWithStore(store);
    const mode = fs.statSync(filePath).mode & 0o777;
    assert.equal(mode, 0o600);
    assert.match(fs.readFileSync(filePath, 'utf8'), /aes-256-gcm/);
    assert.doesNotMatch(fs.readFileSync(filePath, 'utf8'), /synthetic-access-value/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function testServerConfig() {
  const encodedKey = randomBytes(32).toString('base64');
  const config = loadServerSecurityConfig({
    SESSION_SECRET: 'synthetic-session-secret-with-sufficient-length',
    CREDENTIAL_ENCRYPTION_KEY: encodedKey
  });
  assert.equal(config.credentialEncryptionKey.length, 32);
  assert.throws(() => loadServerSecurityConfig({}), /secret manager/);
  assert.throws(() => loadServerSecurityConfig({
    SESSION_SECRET: 'short',
    CREDENTIAL_ENCRYPTION_KEY: encodedKey
  }), /SESSION_SECRET/);
  assert.throws(() => loadServerSecurityConfig({
    SESSION_SECRET: 'synthetic-session-secret-with-sufficient-length',
    CREDENTIAL_ENCRYPTION_KEY: 'not-a-32-byte-key'
  }), /CREDENTIAL_ENCRYPTION_KEY/);
}

function testClientBoundary() {
  const client = fs.readFileSync(path.join(process.cwd(), 'src', 'main.js'), 'utf8');
  assert.doesNotMatch(client, /process\.env|node:crypto|SESSION_SECRET|CREDENTIAL_ENCRYPTION_KEY|localStorage|sessionStorage/i);
  assert.doesNotMatch(client, /GMAIL_LIVE_ACCESS_TOKEN|GMAIL_REFRESH_TOKEN|GOOGLE_CLIENT_SECRET|https:\/\/gmail\.googleapis\.com/i);
  assert.match(client, /const API_BASE = '\/api\/pilot'/);
  assert.match(client, /fetch\(API_BASE \+ path/);
}

async function testAsyncSecurityBoundaries() {
  const credentialStore = new MemoryAsyncRecordStore();
  const vault = new AsyncCredentialVault({ key: randomBytes(32), store: credentialStore });
  await vault.save({
    accountId: 'account-synthetic',
    provider: 'gmail',
    credentials: { refreshToken: 'synthetic-refresh-value' }
  });
  assert.doesNotMatch(JSON.stringify([...credentialStore.records.values()]), /synthetic-refresh-value/);
  assert.equal((await vault.read({ accountId: 'account-synthetic', provider: 'gmail' })).refreshToken, 'synthetic-refresh-value');
  assert.equal(await vault.delete({ accountId: 'account-synthetic' }), true);

  const sessionStore = new MemoryAsyncRecordStore();
  const sessions = new AsyncSessionStore({
    secret: randomBytes(32),
    store: sessionStore,
    idFactory: () => 'synthetic-async-session-id'
  });
  const created = await sessions.create({ userId: 'synthetic-user' });
  assert.equal((await sessions.readFromCookie(`${SESSION_COOKIE_NAME}=${created.token}`)).userId, 'synthetic-user');
  assert.equal(await sessions.read(`${created.token}tampered`), null);
  assert.equal(await sessions.revokeFromCookie(`${SESSION_COOKIE_NAME}=${created.token}`), true);
  assert.equal(await sessions.read(created.token), null);
}

testSessions();
testVaultWithStore(new MemorySealedCredentialStore());
testFileStore();
testServerConfig();
testClientBoundary();
await testAsyncSecurityBoundaries();
console.log('Security boundary tests passed; sessions and provider credentials remain server-side while the client uses only the same-origin pilot API.');
