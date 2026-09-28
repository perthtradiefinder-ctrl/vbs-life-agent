import { CredentialVault, MemorySealedCredentialStore } from './credential-vault.mjs';
import { loadServerSecurityConfig } from './config.mjs';
import { SessionStore } from './session-store.mjs';

export * from './credential-vault.mjs';
export * from './config.mjs';
export * from './session-store.mjs';

export function createServerSecurityBoundary({ env = process.env, credentialStore, clock, sessionTtlMs } = {}) {
  const config = loadServerSecurityConfig(env);
  const sessions = new SessionStore({ secret: config.sessionSecret, clock, ttlMs: sessionTtlMs });
  const credentials = new CredentialVault({
    key: config.credentialEncryptionKey,
    store: credentialStore || new MemorySealedCredentialStore()
  });
  return Object.freeze({ sessions, credentials });
}
