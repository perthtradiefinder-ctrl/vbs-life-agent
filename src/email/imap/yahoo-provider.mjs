import { ImapSmtpEmailProvider } from './provider.mjs';

export const YAHOO_IMAP_CONFIG = Object.freeze({
  imapHost: 'imap.mail.yahoo.com',
  imapPort: 993,
  smtpHost: 'smtp.mail.yahoo.com',
  smtpPort: 465,
  requireTls: true
});

export class YahooEmailProvider extends ImapSmtpEmailProvider {
  constructor({ accountId, displayLabel = 'Yahoo account', providerAccountId = 'yahoo-account', transport } = {}) {
    super({
      accountId,
      displayLabel,
      providerAccountId,
      providerType: 'yahoo',
      transport,
      manualAuth: {
        mode: 'yahoo_app_password_server_secret',
        requiredSecretKeys: ['YAHOO_EMAIL', 'YAHOO_APP_PASSWORD']
      },
      supportsFullSearch: true,
      supportsBodyRead: true
    });
  }
}
