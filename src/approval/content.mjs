import { createHash } from 'node:crypto';
import { normalizeRecipients } from '../email/contracts.mjs';

function text(value, label, maxLength, { allowEmpty = false } = {}) {
  if (typeof value !== 'string' || value.length > maxLength || (!allowEmpty && value.length === 0)) {
    throw new TypeError(`${label} is invalid`);
  }
  if (label !== 'Body' && /[\r\n]/.test(value)) throw new TypeError(`${label} contains a line break`);
  return value;
}

function validateAddress(address) {
  const value = text(address, 'Recipient address', 320);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new TypeError('Recipient address is invalid');
  return value;
}

function normalizeRecipient(recipient) {
  const name = text(recipient?.name || '', 'Recipient name', 200, { allowEmpty: true });
  const address = validateAddress(recipient?.address);
  return { name, address };
}

export function normalizeOutboundContent({
  providerType,
  accountId,
  recipients,
  subject,
  body,
  threadId = null,
  replyToMessageId,
  providerAccountId,
  accountLabel
} = {}) {
  const normalizedRecipients = normalizeRecipients({
    to: (recipients?.to || []).map(normalizeRecipient),
    cc: (recipients?.cc || []).map(normalizeRecipient),
    bcc: (recipients?.bcc || []).map(normalizeRecipient)
  });
  const recipientCount = normalizedRecipients.to.length + normalizedRecipients.cc.length + normalizedRecipients.bcc.length;
  if (recipientCount === 0) throw new TypeError('At least one recipient is required');

  const normalized = {
    providerType: text(providerType, 'Provider type', 64),
    accountId: text(accountId, 'Account ID', 96),
    recipients: normalizedRecipients,
    subject: text(subject, 'Subject', 998, { allowEmpty: true }),
    body: text(body, 'Body', 100_000, { allowEmpty: true }),
    threadId: threadId === null || threadId === undefined ? null : text(threadId, 'Thread ID', 160)
  };
  if (replyToMessageId !== undefined) normalized.replyToMessageId = text(replyToMessageId, 'Reply message ID', 240);
  if (providerAccountId !== undefined) normalized.providerAccountId = text(providerAccountId, 'Provider account ID', 240);
  if (accountLabel !== undefined) normalized.accountLabel = text(accountLabel, 'Account label', 320);
  return Object.freeze(normalized);
}

function canonicalRecipients(recipients) {
  return ['to', 'cc', 'bcc'].map((kind) => [
    kind,
    recipients[kind].map((recipient) => [recipient.name, recipient.address])
  ]);
}

export function computeApprovalHash(content) {
  const normalized = normalizeOutboundContent(content);
  const fields = [
    ['providerType', normalized.providerType],
    ['accountId', normalized.accountId],
    ['recipients', canonicalRecipients(normalized.recipients)],
    ['subject', normalized.subject],
    ['body', normalized.body],
    ['threadId', normalized.threadId]
  ];
  if (normalized.replyToMessageId !== undefined) fields.push(['replyToMessageId', normalized.replyToMessageId]);
  if (normalized.providerAccountId !== undefined) fields.push(['providerAccountId', normalized.providerAccountId]);
  if (normalized.accountLabel !== undefined) fields.push(['accountLabel', normalized.accountLabel]);
  const canonical = JSON.stringify(fields);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function sameApprovalContent(left, right) {
  return computeApprovalHash(left) === computeApprovalHash(right);
}
