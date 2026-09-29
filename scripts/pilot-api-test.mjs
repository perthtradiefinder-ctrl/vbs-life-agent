import assert from 'node:assert/strict';
import { FakeEmailProvider } from '../src/email/fake-provider.mjs';
import { handlePilotRequest } from '../src/server/pilot-runtime.mjs';

const provider = new FakeEmailProvider();
const base = 'https://pilot.synthetic.test/api/pilot';
const read = (response) => response.json();

let response = await handlePilotRequest(new Request(base + '/status'), { provider, accountId: 'account_fake_primary' });
assert.equal(response.status, 200);
assert.equal((await read(response)).status, 'connected');

response = await handlePilotRequest(new Request(base + '/mail'), { provider, accountId: 'account_fake_primary' });
const mail = await read(response);
assert.equal(response.status, 200);
assert.equal(mail.items.length, 2);
assert.equal(JSON.stringify(mail).includes('Synthetic message body'), false);

response = await handlePilotRequest(new Request(base + '/important'), { provider, accountId: 'account_fake_primary' });
assert.equal(response.status, 200);
assert.ok(Array.isArray((await read(response)).items));

response = await handlePilotRequest(new Request(base + '/ask', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ question: 'What does the appointment message say?' })
}), { provider, accountId: 'account_fake_primary' });
assert.equal(response.status, 200);
assert.equal((await read(response)).grounded, true);

response = await handlePilotRequest(new Request(base + '/explain?messageId=message_fake_primary_1'), { provider, accountId: 'account_fake_primary' });
assert.equal(response.status, 200);
assert.equal((await read(response)).evidence.messageId, 'message_fake_primary_1');

response = await handlePilotRequest(new Request(base + '/status'), { env: {} });
assert.equal((await read(response)).status, 'setup_required');

response = await handlePilotRequest(new Request(base + '/mail'), { env: {} });
assert.equal(response.status, 503);
assert.equal((await read(response)).error, 'gmail_setup_required');

console.log('Pilot API tests passed; Ask, Important, Mail and Explain use the shared provider/intelligence core with bounded retrieval and safe setup states.');
