import {
  ImapSmtpEmailProvider,
  ImapSmtpTransport
} from '../src/email/index.mjs';

const required = ['IMAP_HOST', 'IMAP_PORT', 'IMAP_USERNAME', 'IMAP_PASSWORD'];
const missing = required.filter((key) => !process.env[key]);

if (missing.length > 0) {
  console.error(`BLOCKED: ${missing.join(', ')} not configured for a dedicated IMAP test account. No live request was made.`);
  process.exit(2);
}

console.error('BLOCKED: live IMAP protocol driver is not configured in this repository checkpoint. No live request was made.');
process.exit(2);

// Kept as the intended server-side construction boundary for the future live driver.
// eslint-disable-next-line no-unreachable
new ImapSmtpEmailProvider({
  accountId: 'account_imap_live',
  displayLabel: 'Dedicated IMAP test account',
  providerAccountId: process.env.IMAP_USERNAME,
  transport: new ImapSmtpTransport({
    config: {
      imapHost: process.env.IMAP_HOST,
      imapPort: Number(process.env.IMAP_PORT),
      smtpHost: process.env.SMTP_HOST,
      smtpPort: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined,
      requireTls: true
    },
    driver: null
  })
});
