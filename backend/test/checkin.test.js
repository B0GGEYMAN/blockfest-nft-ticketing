import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeDoorCode } from '../../shared/checkin.js';
import { ALICE, BOB, RELAY, SCANNER, checkInMessage, createHarness, sign } from './helpers.js';

const challenge = (h, tokenId = '7', holder = ALICE) => h.call('post', '/api/checkin/challenge', { body: { tokenId, holder } });
/** Scan at the door of event 1. */
const scan = (h, code, as = SCANNER) => h.call('post', '/api/checkin/verify', { body: { eventId: '1', code }, as });

/** Request a challenge and sign it, as the ticket page does. */
async function doorCode(h, { tokenId = '7', holder = ALICE, signer = ALICE, change = {} } = {}) {
  const message = checkInMessage((await challenge(h, tokenId, holder)).body);
  return encodeDoorCode({ ...message, ...change, signature: sign(signer, { ...message, ...change }) });
}

const assertError = (result, status, code) => {
  assert.equal(result.body.error?.code, code);
  assert.equal(result.status, status);
};

test('a fresh code admits the holder once', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  const result = await scan(h, code);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'admitted');
  assert.deepEqual(h.chain.submitted, ['7']);

  assertError(await scan(h, code), 409, 'already_used');
  assertError(await challenge(h), 409, 'already_used');
});

test('a challenge says how long it lasts, for phones whose clock is wrong', async () => {
  const h = createHarness();
  const { body } = await challenge(h);
  assert.equal(body.expiresIn, 60);
  assert.equal(body.expiresAt, h.clock.now + 60);
});

test('two scanners racing on one code produce one check-in', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  const results = await Promise.all([scan(h, code), scan(h, code)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(h.chain.submitted.length, 1);
});

test('an old screenshot is refused after the code expires', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  h.clock.now += 60;
  assertError(await scan(h, code), 410, 'code_expired');
});

test('a holder cannot stretch a code by signing a later expiry', async () => {
  const h = createHarness();
  const longer = await doorCode(h, { change: { expiresAt: h.clock.now + 5_000 } });
  h.clock.now += 61;
  assertError(await scan(h, longer), 409, 'code_spent');
});

test('a code signed by anyone but the holder is refused', async () => {
  const h = createHarness();
  assertError(await scan(h, await doorCode(h, { signer: BOB })), 422, 'bad_signature');
  assert.equal(h.chain.submitted.length, 0);
});

test('a nonce issued for one ticket cannot admit another', async () => {
  const h = createHarness();
  assertError(await scan(h, await doorCode(h, { change: { tokenId: '8' } })), 422, 'code_mismatch');
});

test('a ticket for a copy of the event does not open this door', async () => {
  const h = createHarness();
  // Another organiser creates a free event with the same name and makes our staff and the relay its scanners.
  // The contract asks neither of them for consent.
  h.chain.events[2] = { ...h.chain.events[1], organiser: BOB };
  h.chain.tickets[99] = { owner: BOB, eventId: '2', tier: 'vip', used: false };
  h.chain.scanners.add(`2:${SCANNER}`).add(`2:${RELAY}`);

  const fake = await doorCode(h, { tokenId: '99', holder: BOB, signer: BOB });
  assertError(await scan(h, fake), 422, 'wrong_event');
  const relabelled = await doorCode(h, { tokenId: '99', holder: BOB, signer: BOB, change: { eventId: '1' } });
  assertError(await scan(h, relabelled), 422, 'code_mismatch');
  assert.deepEqual(h.chain.submitted, []);
});

test('a door has to say which event it is for', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  assertError(await h.call('post', '/api/checkin/verify', { body: { code }, as: SCANNER }), 400, 'invalid_input');
  assert.equal((await scan(h, code)).status, 200, 'the refusal must not use up the code');
});

test('a ticket sold after the code was made is refused', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  h.chain.tickets[7].owner = BOB;
  assertError(await scan(h, code), 403, 'not_holder');
});

test('only authorised, signed-in scanners can scan', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  assertError(await scan(h, code, null), 401, 'sign_in_required');
  assertError(await scan(h, code, BOB), 403, 'not_scanner');
  h.chain.scanners.delete(`1:${RELAY}`);
  assertError(await scan(h, code), 409, 'relay_not_authorised');
  h.chain.scanners.add(`1:${RELAY}`);
  assert.equal((await scan(h, code)).status, 200, 'refusals must not use up the code');
});

test('a wallet that is no scanner cannot make the server read the contract again and again', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  let reads = 0;
  const { canCheckIn } = h.chain;
  h.chain.canCheckIn = async (...args) => (reads++, canCheckIn(...args));

  const burst = await Promise.all(Array.from({ length: 240 }, () => scan(h, code, BOB)));
  assert.equal(burst.filter(({ status }) => status === 403).length, 10);
  assert.equal(burst.filter(({ status }) => status === 429).length, 230);
  assert.equal(reads, 10);
  assert.equal((await scan(h, code)).status, 200, 'other wallets are not affected');
  h.clock.now += 60;
  assertError(await scan(h, code, BOB), 403, 'not_scanner');
});

test('a real scanner is never stopped, whatever codes they are shown', async () => {
  const h = createHarness();
  // Status 403 as well: the guest shows a code for a ticket that somebody else holds by now.
  const code = await doorCode(h);
  h.chain.tickets[7].owner = BOB;
  for (let i = 0; i < 30; i++) assertError(await scan(h, code), 403, 'not_holder');
  // Many check-ins of one wallet wait for the network at the same time.
  h.chain.tickets[7].owner = ALICE;
  const mined = Promise.withResolvers();
  h.chain.checkIn = async () => (await mined.promise, { hash: '0x1', confirmed: true });
  const waiting = [];
  for (let i = 100; i < 130; i++) {
    h.chain.tickets[i] = { owner: ALICE, eventId: '1', tier: 'general', used: false };
    waiting.push(scan(h, await doorCode(h, { tokenId: String(i) })));
    await new Promise(setImmediate);
  }
  mined.resolve();
  assert.deepEqual(new Set((await Promise.all(waiting)).map(({ status }) => status)), new Set([200]));
  // A node that fails is not the scanner's fault either.
  const { canCheckIn } = h.chain;
  h.chain.canCheckIn = async () => { throw new Error('node is down'); };
  const last = await doorCode(h, { tokenId: '8' });
  for (let i = 0; i < 30; i++) assertError(await scan(h, last), 500, 'internal');
  h.chain.canCheckIn = canCheckIn;
  assert.equal((await scan(h, last)).status, 200);
});

test('an unconfirmed transaction keeps the ticket locked', async () => {
  const h = createHarness();
  h.chain.outcome = { confirmed: false };
  assert.equal((await scan(h, await doorCode(h))).body.status, 'pending');
  assertError(await scan(h, await doorCode(h)), 409, 'in_progress');
});

test('a failed transaction frees the ticket for a new code', async () => {
  const h = createHarness();
  h.chain.outcome = { error: 'reverted' };
  const code = await doorCode(h);
  assertError(await scan(h, code), 502, 'chain_rejected');
  h.chain.outcome = { confirmed: true };
  assertError(await scan(h, code), 409, 'code_spent');
  assert.equal((await scan(h, await doorCode(h))).status, 200);
});

test('a guest checked in on chain is admitted even if the lock cannot be removed', async () => {
  const h = createHarness();
  const code = await doorCode(h);
  const { take } = h.store;
  h.store.take = async (kind, key) => {
    if (kind === 'lock') throw new Error('store is down');
    return take(kind, key);
  };
  const result = await scan(h, code);
  assert.equal(h.chain.tickets[7].used, true);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'admitted');
});

test('a store that hangs does not delay an admission that is on chain', { timeout: 1_000 }, async () => {
  const h = createHarness();
  const code = await doorCode(h);
  const { take } = h.store;
  h.store.take = (kind, key) => (kind === 'lock' ? new Promise(() => {}) : take(kind, key));
  assert.equal((await scan(h, code)).body.status, 'admitted');
});

test('no codes are issued for missing tickets, other wallets, cancelled events or closed doors', async () => {
  const h = createHarness();
  assertError(await challenge(h, '99'), 404, 'ticket_not_found');
  assertError(await challenge(h, '7', BOB), 403, 'not_holder');
  assertError(await challenge(h, 'abc'), 400, 'invalid_input');
  h.chain.events[1].startTime = h.clock.now + 12 * 3_600 + 1;
  assertError(await challenge(h), 409, 'doors_closed');
  h.chain.events[1].startTime = h.clock.now - 10;
  h.chain.events[1].endTime = h.clock.now - 1;
  assertError(await challenge(h), 409, 'event_over');
  h.chain.events[1].cancelled = true;
  assertError(await challenge(h), 409, 'event_cancelled');
});

test('junk codes are refused without touching the chain', async () => {
  const h = createHarness();
  assertError(await scan(h, 'https://example.com'), 400, 'unreadable_code');
  assertError(await h.call('post', '/api/checkin/verify', { as: SCANNER }), 400, 'unreadable_code');
});
