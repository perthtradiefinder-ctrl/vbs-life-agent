import { createHmac, timingSafeEqual } from 'node:crypto';

export class ApprovalPermitError extends Error {
  constructor(code) {
    super('Outbound approval permit is not valid.');
    this.name = 'ApprovalPermitError';
    this.code = code;
  }
}

function canonical(permit) {
  return JSON.stringify([
    permit.version,
    permit.approvalId,
    permit.providerType,
    permit.accountId,
    permit.contentHash,
    permit.idempotencyKey,
    permit.expiresAt
  ]);
}

function text(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new TypeError(`${label} is invalid`);
  }
  return value;
}

export class ApprovalAuthority {
  #secret;
  #clock;
  #consumed = new Set();

  constructor({ secret, clock = () => Date.now() } = {}) {
    const buffer = Buffer.isBuffer(secret) ? Buffer.from(secret) : Buffer.from(secret || '', 'utf8');
    if (buffer.length < 32) throw new TypeError('Approval authority requires at least 32 bytes of server-side secret material');
    if (typeof clock !== 'function') throw new TypeError('Approval authority clock is required');
    this.#secret = buffer;
    this.#clock = clock;
  }

  #signature(payload) {
    return createHmac('sha256', this.#secret).update(canonical(payload)).digest('base64url');
  }

  issue({ approvalId, providerType, accountId, contentHash, idempotencyKey, expiresAt } = {}) {
    const permit = {
      version: 1,
      approvalId: text(approvalId, 'Approval ID'),
      providerType: text(providerType, 'Provider type', 64),
      accountId: text(accountId, 'Account ID', 96),
      contentHash: text(contentHash, 'Content hash', 128),
      idempotencyKey: text(idempotencyKey, 'Idempotency key', 128),
      expiresAt
    };
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.#clock()) {
      throw new ApprovalPermitError('expired');
    }
    return Object.freeze({ ...permit, signature: this.#signature(permit) });
  }

  verify(permit, expected = {}) {
    if (!permit || permit.version !== 1 || typeof permit.signature !== 'string') {
      throw new ApprovalPermitError('invalid');
    }
    const expectedSignature = Buffer.from(this.#signature(permit), 'utf8');
    const actualSignature = Buffer.from(permit.signature, 'utf8');
    if (expectedSignature.length !== actualSignature.length || !timingSafeEqual(expectedSignature, actualSignature)) {
      throw new ApprovalPermitError('invalid');
    }
    if (permit.expiresAt <= this.#clock()) throw new ApprovalPermitError('expired');

    for (const field of ['providerType', 'accountId', 'contentHash', 'idempotencyKey']) {
      if (expected[field] !== undefined && permit[field] !== expected[field]) {
        throw new ApprovalPermitError('content_mismatch');
      }
    }
    return true;
  }

  consume(permit, expected = {}) {
    this.verify(permit, expected);
    const key = `${permit.approvalId}:${permit.idempotencyKey}`;
    if (this.#consumed.has(key)) throw new ApprovalPermitError('already_used');
    this.#consumed.add(key);
    return true;
  }
}
