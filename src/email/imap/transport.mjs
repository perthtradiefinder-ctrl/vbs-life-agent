import { EmailProviderError } from '../contracts.mjs';

const REQUIRED_DRIVER_METHODS = Object.freeze([
  'listMailboxes',
  'searchMessages',
  'getMessage',
  'getThread',
  'health'
]);

function requireTlsConfig(config = {}) {
  if (config.requireTls !== true) throw new TypeError('IMAP/SMTP transport requires TLS');
  if (typeof config.imapHost !== 'string' || config.imapHost.length === 0) throw new TypeError('IMAP host is required');
  if (!Number.isSafeInteger(config.imapPort) || config.imapPort <= 0) throw new TypeError('IMAP port is required');
  if (config.smtpHost !== undefined && typeof config.smtpHost !== 'string') throw new TypeError('SMTP host is invalid');
  if (config.smtpPort !== undefined && (!Number.isSafeInteger(config.smtpPort) || config.smtpPort <= 0)) throw new TypeError('SMTP port is invalid');
}

export class ImapSmtpTransport {
  #driver;
  #config;

  constructor({ config, driver } = {}) {
    requireTlsConfig(config);
    for (const method of REQUIRED_DRIVER_METHODS) {
      if (!driver || typeof driver[method] !== 'function') throw new TypeError(`IMAP/SMTP driver is missing ${method}`);
    }
    this.#config = Object.freeze({
      imapHost: config.imapHost,
      imapPort: config.imapPort,
      smtpHost: config.smtpHost || null,
      smtpPort: config.smtpPort || null,
      requireTls: true
    });
    this.#driver = driver;
  }

  get config() {
    return this.#config;
  }

  async #call(method, payload, traceRef) {
    try {
      return await this.#driver[method](payload);
    } catch (error) {
      if (error instanceof EmailProviderError) throw error;
      throw new EmailProviderError('unavailable', { traceRef, retryable: true });
    }
  }

  listMailboxes(payload = {}) {
    return this.#call('listMailboxes', payload, payload.traceRef);
  }

  searchMessages(payload = {}) {
    return this.#call('searchMessages', payload, payload.traceRef);
  }

  getMessage(payload = {}) {
    return this.#call('getMessage', payload, payload.traceRef);
  }

  getThread(payload = {}) {
    return this.#call('getThread', payload, payload.traceRef);
  }

  health(payload = {}) {
    return this.#call('health', payload, payload.traceRef);
  }
}
