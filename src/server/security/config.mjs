import { Buffer } from 'node:buffer';

const MIN_SESSION_SECRET_BYTES = 32;
const CREDENTIAL_KEY_BYTES = 32;

function requiredText(env, name) {
  const value = env[name];
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${name} must be supplied by the server secret manager`);
  return value;
}

export function loadServerSecurityConfig(env = process.env) {
  const sessionSecret = requiredText(env, 'SESSION_SECRET');
  if (Buffer.byteLength(sessionSecret, 'utf8') < MIN_SESSION_SECRET_BYTES) {
    throw new Error('SESSION_SECRET is too short');
  }
  const encodedKey = requiredText(env, 'CREDENTIAL_ENCRYPTION_KEY');
  const credentialEncryptionKey = Buffer.from(encodedKey, 'base64');
  if (credentialEncryptionKey.length !== CREDENTIAL_KEY_BYTES) {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY must decode to 32 bytes');
  }
  return Object.freeze({ sessionSecret, credentialEncryptionKey });
}
