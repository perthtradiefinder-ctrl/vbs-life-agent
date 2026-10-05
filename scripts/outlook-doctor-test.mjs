import assert from 'node:assert/strict';
import { runOutlookDoctor } from '../src/server/outlook-doctor.mjs';

function providerFor({ sender = 'external@synthetic.test', recipient = 'owner@synthetic.test', isDraft = false } = {}) {
  return {
    async getMessage() {
      return {
        message: {
          providerMessageId: 'provider-source-1',
          threadId: 'thread-1',
          isDraft,
          sender: { name: 'Synthetic', address: sender },
          recipients: {
            to: [{ name: '', address: recipient }],
            cc: [],
            bcc: []
          }
        }
      };
    }
  };
}

function client({ proxyError = null } = {}) {
  return {
    async executeOutlookProfile() {
      return { id: 'account-provider-1', mail: 'owner@synthetic.test' };
    },
    async probeOutlookProxyRead({ messageId }) {
      if (proxyError) throw proxyError;
      return { id: messageId, isDraft: false, conversationId: 'thread-1' };
    }
  };
}

let result = await runOutlookDoctor({
  provider: providerFor(),
  composioClient: client(),
  getSessionId: async () => 'synthetic-session',
  messageId: 'source-1',
  sessionMode: 'created_from_user'
});
assert.equal(result.status, 'ready');
assert.equal(result.recommendation, 'controlled_send_candidate');
assert.equal(result.checks.session.state, 'pass');
assert.equal(result.checks.account.state, 'pass');
assert.equal(result.checks.source.direction, 'inbound_primary');
assert.equal(result.checks.proxyReadback.state, 'pass');
assert.equal(result.checks.mailboxWrites.state, 'not_attempted');

result = await runOutlookDoctor({
  provider: providerFor({ sender: 'owner@synthetic.test', recipient: 'external@synthetic.test' }),
  composioClient: client(),
  getSessionId: async () => 'synthetic-session',
  messageId: 'source-1'
});
assert.equal(result.status, 'attention');
assert.equal(result.recommendation, 'choose_inbound_message');
assert.equal(result.checks.source.direction, 'self_authored_primary');

const proxyError = Object.assign(new Error('private provider text'), { status: 400, code: 'private-code' });
result = await runOutlookDoctor({
  provider: providerFor(),
  composioClient: client({ proxyError }),
  getSessionId: async () => 'synthetic-session',
  messageId: 'source-1',
  sessionMode: 'configured_static'
});
assert.equal(result.status, 'attention');
assert.equal(result.recommendation, 'inspect_proxy_backend_rejection');
assert.deepEqual(result.checks.proxyReadback, {
  state: 'fail',
  http: 400,
  category: 'invalid_request',
  reason: 'proxy_400_unclassified'
});
assert.equal(JSON.stringify(result).includes('private'), false);

for (const testCase of [
  {
    error: Object.assign(new Error('Proxy Execute requires an explicitly allowed Project API key'), { status: 400 }),
    reason: 'api_key_proxy_permission',
    recommendation: 'enable_proxy_execute_on_project_key'
  },
  {
    error: Object.assign(new Error('Proxy execution is disabled for this session'), { status: 400 }),
    reason: 'session_proxy_disabled',
    recommendation: 'fix_session_proxy_capability'
  },
  {
    error: Object.assign(new Error('Cross-domain requests must use the same domain'), { status: 400 }),
    reason: 'proxy_domain_restriction',
    recommendation: 'fix_proxy_request_contract'
  },
  {
    error: Object.assign(new Error('Invalid parameter type for query parameter'), { status: 400 }),
    reason: 'proxy_parameter_rejected',
    recommendation: 'fix_proxy_request_contract'
  },
  {
    error: Object.assign(new Error('Invalid endpoint URL'), { status: 400 }),
    reason: 'proxy_endpoint_rejected',
    recommendation: 'fix_proxy_request_contract'
  }
]) {
  result = await runOutlookDoctor({
    provider: providerFor(),
    composioClient: client({ proxyError: testCase.error }),
    getSessionId: async () => 'synthetic-session',
    messageId: 'source-1',
    sessionMode: 'created_from_user'
  });
  assert.equal(result.checks.proxyReadback.reason, testCase.reason);
  assert.equal(result.recommendation, testCase.recommendation);
  assert.equal(JSON.stringify(result).includes(testCase.error.message), false);
}

result = await runOutlookDoctor({
  provider: providerFor({ sender: 'alias@synthetic.test', recipient: 'alias2@synthetic.test' }),
  composioClient: client(),
  getSessionId: async () => 'synthetic-session',
  messageId: 'source-1'
});
assert.equal(result.status, 'attention');
assert.equal(result.recommendation, 'verify_account_alias_binding');
assert.equal(result.checks.source.direction, 'alias_or_unresolved');

result = await runOutlookDoctor({
  provider: providerFor(),
  composioClient: client(),
  getSessionId: async () => { throw Object.assign(new Error('secret session failure'), { status: 401 }); },
  messageId: 'source-1'
});
assert.equal(result.status, 'attention');
assert.equal(result.recommendation, 'fix_session');
assert.equal(result.checks.session.state, 'fail');
assert.equal(JSON.stringify(result).includes('secret session failure'), false);

console.log('Outlook doctor checks passed: proxy failures are reduced to a fixed safe reason/recommendation allowlist, no raw provider text escapes, no mailbox write is attempted, and unsafe/self-authored sources fail closed.');
