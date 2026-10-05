import { EmailProviderError } from '../email/contracts.mjs';

const SAFE_CATEGORIES = new Set([
  'invalid_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'rate_limited',
  'unavailable',
  'unknown'
]);

function failure(error) {
  const http = Number.isInteger(error?.status) ? error.status : null;
  let category = error instanceof EmailProviderError ? error.category : null;
  if (!SAFE_CATEGORIES.has(category)) {
    category =
      http === 400 ? 'invalid_request'
        : http === 401 ? 'unauthorized'
          : http === 403 ? 'forbidden'
            : http === 404 ? 'not_found'
              : http === 429 ? 'rate_limited'
                : http !== null && http >= 500 ? 'unavailable'
                  : 'unknown';
  }
  return { state: 'fail', http, category };
}

function proxyFailureReason(error) {
  const text = [error?.code, error?.message]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();

  if ((text.includes('proxy') && text.includes('api key'))
    || (text.includes('proxy execute') && (text.includes('permission') || text.includes('allowed') || text.includes('access')))) {
    return 'api_key_proxy_permission';
  }
  if ((text.includes('proxy') && text.includes('disabled'))
    || text.includes('enable_proxy_execution')
    || (text.includes('workbench') && text.includes('disabled'))
    || (text.includes('sandbox') && text.includes('disabled'))) {
    return 'session_proxy_disabled';
  }
  if (text.includes('cross-domain') || text.includes('cross domain')
    || (text.includes('domain') && text.includes('same'))) {
    return 'proxy_domain_restriction';
  }
  if (text.includes('parameter') || text.includes('query parameter') || text.includes('header parameter')) {
    return 'proxy_parameter_rejected';
  }
  if (text.includes('endpoint') || text.includes('invalid url') || text.includes('invalid uri')) {
    return 'proxy_endpoint_rejected';
  }
  if ((text.includes('toolkit') && text.includes('not enabled'))
    || (text.includes('toolkit') && text.includes('not allowed'))) {
    return 'proxy_toolkit_restriction';
  }
  if ((text.includes('connected account') || text.includes('account')) && (text.includes('not found') || text.includes('resolve'))) {
    return 'proxy_account_resolution';
  }
  if (Number.isInteger(error?.status) && error.status === 400) return 'proxy_400_unclassified';
  return 'proxy_failure_unclassified';
}

function proxyRecommendation(reason, sessionMode) {
  if (reason === 'api_key_proxy_permission') return 'enable_proxy_execute_on_project_key';
  if (reason === 'session_proxy_disabled') {
    return sessionMode === 'configured_static'
      ? 'replace_or_recreate_static_session'
      : 'fix_session_proxy_capability';
  }
  if (['proxy_domain_restriction', 'proxy_parameter_rejected', 'proxy_endpoint_rejected', 'proxy_toolkit_restriction'].includes(reason)) {
    return 'fix_proxy_request_contract';
  }
  if (reason === 'proxy_account_resolution') return 'fix_account_binding';
  return 'inspect_proxy_backend_rejection';
}

function address(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function sourceDirection(message, primaryAddress) {
  if (message?.isDraft) return 'draft';
  const sender = address(message?.sender?.address);
  const recipients = [
    ...(message?.recipients?.to || []),
    ...(message?.recipients?.cc || []),
    ...(message?.recipients?.bcc || [])
  ].map((person) => address(person?.address)).filter(Boolean);
  if (primaryAddress && sender === primaryAddress) return 'self_authored_primary';
  if (primaryAddress && recipients.includes(primaryAddress)) return 'inbound_primary';
  return 'alias_or_unresolved';
}

export async function runOutlookDoctor({
  provider,
  composioClient,
  getSessionId,
  messageId,
  accountId = 'account_outlook_pilot',
  sessionMode = 'created_from_user'
} = {}) {
  if (!provider || !composioClient || typeof getSessionId !== 'function') {
    return {
      status: 'attention',
      recommendation: 'server_configuration',
      checks: {
        session: { state: 'fail', mode: sessionMode, category: 'unavailable' },
        account: { state: 'not_run' },
        source: { state: 'not_run' },
        proxyReadback: { state: 'not_run' },
        mailboxWrites: { state: 'not_attempted' }
      }
    };
  }

  const checks = {
    session: {
      state: 'not_run',
      mode: sessionMode,
      proxyCapability: sessionMode === 'configured_static' ? 'unknown_existing_session' : 'requested_enabled'
    },
    account: { state: 'not_run' },
    source: { state: 'not_run' },
    proxyReadback: { state: 'not_run' },
    mailboxWrites: { state: 'not_attempted' }
  };

  let sessionId;
  try {
    sessionId = await getSessionId();
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('session unavailable');
    checks.session.state = 'pass';
  } catch (error) {
    Object.assign(checks.session, failure(error));
    return { status: 'attention', recommendation: 'fix_session', checks };
  }

  let profile;
  let primaryAddress = '';
  try {
    profile = await composioClient.executeOutlookProfile({ sessionId });
    primaryAddress = address(profile?.mail || profile?.userPrincipalName);
    if (!profile?.id || !primaryAddress) throw new Error('profile incomplete');
    checks.account = {
      state: 'pass',
      providerAccountIdPresent: true,
      primaryIdentityPresent: true
    };
  } catch (error) {
    checks.account = failure(error);
    return { status: 'attention', recommendation: 'fix_account_binding', checks };
  }

  let message;
  try {
    const result = await provider.getMessage({ accountId, messageId, includeBody: false });
    message = result?.message;
    if (!message?.providerMessageId || !message?.threadId) throw new Error('source incomplete');
    checks.source = {
      state: 'pass',
      direction: sourceDirection(message, primaryAddress),
      isDraft: Boolean(message.isDraft),
      providerMessageIdPresent: true,
      threadPresent: true
    };
  } catch (error) {
    checks.source = failure(error);
    return { status: 'attention', recommendation: 'fix_source_lookup', checks };
  }

  try {
    const probe = await composioClient.probeOutlookProxyRead({
      sessionId,
      messageId: message.providerMessageId
    });
    if (probe?.id !== message.providerMessageId) throw new Error('proxy source mismatch');
    checks.proxyReadback = { state: 'pass', http: 200 };
  } catch (error) {
    const reason = proxyFailureReason(error);
    checks.proxyReadback = { ...failure(error), reason };
    return {
      status: 'attention',
      recommendation: proxyRecommendation(reason, sessionMode),
      checks
    };
  }

  if (checks.source.direction === 'self_authored_primary') {
    return { status: 'attention', recommendation: 'choose_inbound_message', checks };
  }
  if (checks.source.direction === 'draft') {
    return { status: 'attention', recommendation: 'choose_non_draft_message', checks };
  }
  if (checks.source.direction === 'alias_or_unresolved') {
    return { status: 'attention', recommendation: 'verify_account_alias_binding', checks };
  }

  return { status: 'ready', recommendation: 'controlled_send_candidate', checks };
}
