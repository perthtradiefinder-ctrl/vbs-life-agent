import { EmailProviderError } from './contracts.mjs';

export const EMAIL_PROVIDER_OPERATIONS = Object.freeze([
  'authorize',
  'listAccounts',
  'listFolders',
  'search',
  'getMessage',
  'getThread',
  'createDraft',
  'sendApprovedDraft',
  'health',
  'capabilities'
]);

export class EmailProvider {
  async authorize() { throw new EmailProviderError('not_supported'); }
  async listAccounts() { throw new EmailProviderError('not_supported'); }
  async listFolders() { throw new EmailProviderError('not_supported'); }
  async search() { throw new EmailProviderError('not_supported'); }
  async getMessage() { throw new EmailProviderError('not_supported'); }
  async getThread() { throw new EmailProviderError('not_supported'); }
  async createDraft() { throw new EmailProviderError('not_supported'); }
  async sendApprovedDraft() { throw new EmailProviderError('not_supported'); }
  async health() { throw new EmailProviderError('not_supported'); }
  async capabilities() { throw new EmailProviderError('not_supported'); }
}

export function assertEmailProvider(provider) {
  for (const operation of EMAIL_PROVIDER_OPERATIONS) {
    if (!provider || typeof provider[operation] !== 'function') {
      throw new TypeError(`EmailProvider operation is missing: ${operation}`);
    }
  }
  return provider;
}
