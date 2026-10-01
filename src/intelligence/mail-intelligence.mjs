import { EmailProviderError } from '../email/contracts.mjs';
import { assertEmailProvider } from '../email/provider.mjs';

export const MAX_CHAT_EVIDENCE = 5;
export const MAX_IMPORTANT_SCAN = 8;

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'can', 'did', 'do', 'for', 'from', 'i', 'in', 'is',
  'it', 'me', 'my', 'of', 'on', 'or', 'please', 'show', 'that', 'the', 'this',
  'to', 'was', 'what', 'when', 'which', 'who', 'with', 'you'
]);

const ACTION_PATTERN = /\b(action required|reply|respond|confirm|confirmation|follow[ -]?up|due|deadline|complete|send|call|book|pay|provide|return|review)\b/i;
const APPOINTMENT_PATTERN = /\b(appointment|booking|booked|meeting|consultation|visit)\b/i;
const FINANCE_PATTERN = /\b(invoice|payment|paid|fee|quote|receipt|refund|amount|balance|overdue)\b/i;
const SECURITY_PATTERN = /\b(password|login|sign[ -]?in|verify (?:your )?account|security code|one[ -]?time code|credential)\b/i;
const URGENCY_PATTERN = /\b(urgent|immediately|today|as soon as possible|asap|final notice)\b/i;

function requiredText(value, label, maxLength = 500) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new EmailProviderError('invalid_request');
  }
  return value.trim();
}

function boundedStoryLimit(value, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new EmailProviderError('invalid_request');
  }
  return value;
}

function compact(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function messageText(message) {
  return compact([message.subject, message.body?.text].filter(Boolean).join(' '));
}

function excerpt(text, maxLength = 280) {
  const clean = compact(text);
  if (clean.length <= maxLength) return clean;
  return clean.slice(0, maxLength - 1).trimEnd() + '…';
}

function uniqueMatches(values) {
  return [...new Set(values.map((value) => compact(value)).filter(Boolean))];
}

async function mapConcurrent(items, concurrency, worker) {
  const output = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      output[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return output;
}

export function buildRetrievalQuery(question) {
  const clean = requiredText(question, 'Question', 500)
    .toLowerCase()
    .replace(/[^a-z0-9@.$-]+/g, ' ');
  const tokens = clean
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
  return [...new Set(tokens)].slice(0, 5).join(' ');
}

export function buildRetrievalPlan(question) {
  const asked = requiredText(question, 'Question', 500);
  const lower = asked.toLowerCase();

  if (/\b(what|which).*\b(needs?|need)\b.*\b(attention|action)\b|\banything important\b|\bwhat should i follow up\b/i.test(lower)) {
    return { intent: 'attention', query: '', limit: MAX_IMPORTANT_SCAN };
  }

  if (/\bhow much\b.*\b(pay|owe|due)\b|\b(amount|total)\b.*\b(pay|owe|due)\b/i.test(lower)) {
    return { intent: 'payment_amount', query: 'pay', limit: MAX_CHAT_EVIDENCE };
  }

  if (/\b(invoice|invoices)\b.*\b(due|pay|payment|overdue)\b|\b(due|overdue)\b.*\b(invoice|invoices)\b/i.test(lower)) {
    return { intent: 'invoice_due', query: 'invoice', limit: MAX_CHAT_EVIDENCE };
  }

  return { intent: 'search', query: buildRetrievalQuery(asked), limit: MAX_CHAT_EVIDENCE };
}

export function extractAmounts(text) {
  const input = compact(text);
  const pattern = /\b(?:AUD|USD|NZD|GBP|EUR)\s*\$?\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\b|\$\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?/gi;
  return uniqueMatches(input.match(pattern) || []);
}

export function extractDates(text) {
  const input = compact(text);
  const found = [];
  const patterns = [
    /\b\d{4}-\d{2}-\d{2}\b/g,
    /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g,
    /\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?\b/gi,
    /\b(?:today|tomorrow|tonight)\b/gi
  ];
  for (const pattern of patterns) found.push(...(input.match(pattern) || []));
  return uniqueMatches(found);
}

export function extractActions(text) {
  const input = compact(text);
  if (!input) return [];
  const sentences = input.split(/(?<=[.!?])\s+/);
  return uniqueMatches(sentences.filter((sentence) => ACTION_PATTERN.test(sentence)).map((sentence) => excerpt(sentence, 220))).slice(0, 5);
}

export function suspiciousIndicators(text) {
  const input = compact(text);
  const indicators = [];
  if (/\b(password|credential|security code|one[ -]?time code)\b/i.test(input)) {
    indicators.push({
      code: 'credential_request',
      label: 'Credential request language',
      explanation: 'The message mentions credentials or security codes. Review the sender and destination before acting.'
    });
  }
  if (/\bverify (?:your )?account\b/i.test(input)) {
    indicators.push({
      code: 'account_verification',
      label: 'Account verification request',
      explanation: 'The message asks for account verification. Use the provider or organisation directly rather than trusting an embedded request.'
    });
  }
  if (/\b(click|open|visit|follow)\b.{0,40}\b(link|login|sign[ -]?in)\b/i.test(input)) {
    indicators.push({
      code: 'link_login_request',
      label: 'Link or sign-in request',
      explanation: 'The message combines a link/action prompt with sign-in language. Check the destination independently.'
    });
  }
  if (URGENCY_PATTERN.test(input) && SECURITY_PATTERN.test(input)) {
    indicators.push({
      code: 'urgent_security_request',
      label: 'Urgent security wording',
      explanation: 'Urgency is combined with account or sign-in language. Treat it as a review signal, not proof of fraud.'
    });
  }
  return indicators;
}

function classify(text, { actions, amounts, indicators }) {
  const reasons = [];
  let category = 'general';

  if (indicators.length > 0) {
    category = 'security_review';
    reasons.push('Security-related review signals were detected.');
  } else if (APPOINTMENT_PATTERN.test(text)) {
    category = 'appointment';
    reasons.push('Appointment or booking language was detected.');
  } else if (FINANCE_PATTERN.test(text) || amounts.length > 0) {
    category = 'finance';
    reasons.push('Invoice, payment or amount language was detected.');
  } else if (actions.length > 0) {
    category = 'action';
    reasons.push('A requested action or follow-up was detected.');
  } else {
    reasons.push('No stronger deterministic category signal was detected.');
  }

  return { category, reasons };
}

function importanceFor(message, analysis) {
  let score = 0;
  const reasons = [];
  if (message.readState === 'unread') {
    score += 1;
    reasons.push('Unread message.');
  }
  if (analysis.actions.length > 0) {
    score += 2;
    reasons.push('Contains a requested action or follow-up.');
  }
  if (analysis.dates.length > 0) {
    score += 1;
    reasons.push('Contains a date or time-sensitive reference.');
  }
  if (analysis.amounts.length > 0) {
    score += 1;
    reasons.push('Contains a monetary amount.');
  }
  if (analysis.suspiciousIndicators.length > 0) {
    score += 2;
    reasons.push('Contains cautious security-review indicators.');
  }
  return {
    score,
    important: score >= 2,
    reasons
  };
}

function evidenceFrom(message) {
  const body = compact(message.body?.text);
  return {
    evidenceId: `mail:${message.accountId}:${message.id}`,
    accountId: message.accountId,
    messageId: message.id,
    providerMessageId: message.providerMessageId || null,
    threadId: message.threadId,
    sender: {
      name: message.sender?.name || '',
      address: message.sender?.address || ''
    },
    subject: message.subject || '',
    timestamp: message.timestamp,
    snippet: excerpt(body || message.subject || '', 240),
    attachments: (message.attachmentRefs || []).map((attachment) => ({
      id: attachment.id,
      filename: attachment.filename,
      mediaType: attachment.mediaType,
      size: attachment.size
    }))
  };
}

export function analyzeMessage(message) {
  if (!message || typeof message !== 'object') throw new EmailProviderError('invalid_request');
  const text = messageText(message);
  const amounts = extractAmounts(text);
  const dates = extractDates(text);
  const actions = extractActions(text);
  const indicators = suspiciousIndicators(text);
  const classification = classify(text, { actions, amounts, indicators });
  const base = {
    summary: excerpt(message.body?.text || message.subject || '', 280),
    classification,
    actions,
    dates,
    amounts,
    suspiciousIndicators: indicators,
    suspiciousVerdict: indicators.length > 0 ? 'review_recommended' : 'no_indicator_detected'
  };
  return {
    ...base,
    importance: importanceFor(message, base),
    evidence: evidenceFrom(message)
  };
}

export class MailIntelligence {
  #provider;

  constructor({ provider } = {}) {
    this.#provider = assertEmailProvider(provider);
  }

  async #retrieve({ accountId, query, limit }) {
    requiredText(accountId, 'Account ID', 96);
    const pageSize = boundedStoryLimit(limit, MAX_CHAT_EVIDENCE);
    if (typeof query !== 'string' || query.length > 500) throw new EmailProviderError('invalid_request');

    const result = await this.#provider.search({
      accountId,
      query: query.trim(),
      limit: pageSize
    });

    const selected = (result.items || []).slice(0, pageSize);
    return mapConcurrent(selected, 3, async (candidate) => {
      const full = await this.#provider.getMessage({
        accountId,
        messageId: candidate.id,
        includeBody: true
      });
      return full.message;
    });
  }

  async explainMessage({ accountId, messageId } = {}) {
    requiredText(accountId, 'Account ID', 96);
    requiredText(messageId, 'Message ID', 240);
    const result = await this.#provider.getMessage({
      accountId,
      messageId,
      includeBody: true
    });
    return analyzeMessage(result.message);
  }

  async importantMail({ accountId, query = '', limit = MAX_IMPORTANT_SCAN } = {}) {
    requiredText(accountId, 'Account ID', 96);
    const pageSize = boundedStoryLimit(limit, MAX_IMPORTANT_SCAN);
    if (typeof query !== 'string' || query.length > 500) throw new EmailProviderError('invalid_request');

    const result = await this.#provider.search({
      accountId,
      query: query.trim(),
      limit: pageSize
    });

    const selected = (result.items || []).slice(0, pageSize);
    const hydrated = await mapConcurrent(selected, 3, async (candidate) => {
      const full = await this.#provider.getMessage({
        accountId,
        messageId: candidate.id,
        includeBody: true
      });
      return full.message;
    });
    const analyses = hydrated
      .map((message) => analyzeMessage(message))
      .filter((analysis) => analysis.importance.important);

    return analyses.sort((left, right) => {
      const scoreDelta = right.importance.score - left.importance.score;
      if (scoreDelta !== 0) return scoreDelta;
      return Date.parse(right.evidence.timestamp) - Date.parse(left.evidence.timestamp);
    });
  }

  async answer({ accountId, question, retrievalQuery, limit = MAX_CHAT_EVIDENCE } = {}) {
    requiredText(accountId, 'Account ID', 96);
    const asked = requiredText(question, 'Question', 500);
    const requestedLimit = boundedStoryLimit(limit, MAX_CHAT_EVIDENCE);
    const plan = retrievalQuery === undefined
      ? buildRetrievalPlan(asked)
      : {
          intent: 'search',
          query: typeof retrievalQuery === 'string' && retrievalQuery.length <= 500 ? retrievalQuery.trim() : null,
          limit: requestedLimit
        };
    if (plan.query === null) throw new EmailProviderError('invalid_request');

    let analyses;
    if (plan.intent === 'attention') {
      analyses = await this.importantMail({
        accountId,
        query: plan.query,
        limit: Math.min(plan.limit, MAX_IMPORTANT_SCAN)
      });
      analyses = analyses.slice(0, MAX_CHAT_EVIDENCE);
    } else {
      const messages = await this.#retrieve({
        accountId,
        query: plan.query,
        limit: Math.min(plan.limit, MAX_CHAT_EVIDENCE)
      });
      analyses = messages.map((message) => analyzeMessage(message));
    }

    if (analyses.length === 0) {
      return {
        question: asked,
        intent: plan.intent,
        queryUsed: plan.query,
        grounded: false,
        status: 'insufficient_evidence',
        answer: 'I could not find enough mailbox evidence to answer that question.',
        evidence: []
      };
    }

    const evidence = analyses.map((analysis, index) => ({
      ...analysis.evidence,
      citation: `[${index + 1}]`
    }));

    const cite = (index) => evidence[index]?.citation || '';
    let selectedIndexes = analyses.map((_, index) => index);
    let answer;

    if (plan.intent === 'attention') {
      const lines = analyses.map((analysis, index) => {
        const subject = analysis.evidence.subject || '(no subject)';
        const reason = analysis.importance.reasons.find((candidate) => candidate !== 'Unread message.')
          || analysis.importance.reasons[0]
          || analysis.summary
          || 'Review recommended.';
        return `${cite(index)} “${subject}” — ${reason}`;
      });
      const citations = evidence.map((item) => item.citation).join(', ');
      answer = `I found ${analyses.length} message${analyses.length === 1 ? '' : 's'} that need attention based on ${citations}. ${lines.join(' ')}`;
    } else if (plan.intent === 'invoice_due') {
      const invoiceMatches = analyses
        .map((analysis, index) => ({ analysis, index }))
        .filter(({ analysis }) => analysis.classification.category === 'finance' || analysis.amounts.length > 0 || /invoice/i.test(analysis.evidence.subject));
      if (invoiceMatches.length === 0) {
        return {
          question: asked,
          intent: plan.intent,
          queryUsed: plan.query,
          grounded: false,
          status: 'insufficient_evidence',
          answer: 'I found matching mail, but not enough evidence to confirm an invoice is due.',
          evidence: []
        };
      }
      selectedIndexes = invoiceMatches.map(({ index }) => index);
      answer = invoiceMatches.map(({ analysis, index }) => {
        const subject = analysis.evidence.subject || '(no subject)';
        const amount = analysis.amounts[0] ? ` Amount: ${analysis.amounts[0]}.` : '';
        const due = analysis.dates[0] ? ` Due/date mentioned: ${analysis.dates[0]}.` : '';
        return `${cite(index)} “${subject}” is invoice/payment-related.${amount}${due}`;
      }).join(' ');
    } else if (plan.intent === 'payment_amount') {
      const amountMatches = analyses
        .map((analysis, index) => ({ analysis, index }))
        .filter(({ analysis }) => analysis.amounts.length > 0);
      if (amountMatches.length === 0) {
        return {
          question: asked,
          intent: plan.intent,
          queryUsed: plan.query,
          grounded: false,
          status: 'insufficient_evidence',
          answer: 'I found payment-related mail, but no payment amount was present in the retrieved evidence.',
          evidence: []
        };
      }
      selectedIndexes = amountMatches.map(({ index }) => index);
      answer = amountMatches.map(({ analysis, index }) => {
        const subject = analysis.evidence.subject || '(no subject)';
        return `${cite(index)} I found ${analysis.amounts.join(', ')} in “${subject}”.`;
      }).join(' ');
    } else {
      answer = analyses.map((analysis, index) => {
        const subject = analysis.evidence.subject || '(no subject)';
        const detail = analysis.summary || analysis.evidence.snippet || 'No message text was available.';
        return `${cite(index)} From “${subject}”: ${detail}`;
      }).join(' ');
    }

    return {
      question: asked,
      intent: plan.intent,
      queryUsed: plan.query,
      grounded: true,
      status: 'grounded',
      answer,
      evidence: evidence.filter((_, index) => selectedIndexes.includes(index)),
      findings: analyses
        .map((analysis, index) => ({
          index,
          evidenceId: analysis.evidence.evidenceId,
          citation: cite(index),
          classification: analysis.classification,
          actions: analysis.actions,
          dates: analysis.dates,
          amounts: analysis.amounts,
          suspiciousIndicators: analysis.suspiciousIndicators,
          suspiciousVerdict: analysis.suspiciousVerdict,
          importance: analysis.importance
        }))
        .filter((finding) => selectedIndexes.includes(finding.index))
        .map(({ index: _index, ...finding }) => finding)
    };
  }}
