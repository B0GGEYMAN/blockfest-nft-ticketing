import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

// Checks that the live client uses the guards tested in tickets.test.js and receipt.test.js.
register('./stubs/hooks.js', import.meta.url);
globalThis.ethereum = {};
const { contract, nodes } = await import('ethers');
const { createLiveClient } = await import('../src/lib/liveClient.js');
const { AppError } = await import('../src/lib/errors.js');
const { currentPrice } = await import('../src/lib/tickets.js');

const client = createLiveClient();
const SHOWN = 20_000n;

/** Contract that sells and refunds one ticket, and notes what was sent to it. */
function fakeContract(methods) {
  const sent = [];
  const mined = (name, args) => async () => ({ status: 1, logs: [{ name, args }] });
  Object.assign(contract, {
    quote: async () => SHOWN,
    buyTicket: async (...args) => (sent.push(args), { wait: mined('TicketPurchased', { tokenId: 5n, price: SHOWN }) }),
    refundTicket: async (...args) => (sent.push(args), { wait: mined('TicketRefunded', { amount: 9_000n }) }),
  }, methods);
  return sent;
}
const buy = () => client.buy({ event: { id: '1' }, tier: { key: 'general', id: 0 }, shownPrice: SHOWN });

test('buying sends at most the shown price plus 3%, as payment and as maximum', async () => {
  const sent = fakeContract({ quote: async () => 20_500n });
  assert.deepEqual(await buy(), { tokenId: '5', price: SHOWN });
  assert.deepEqual(sent, [['1', 0, 20_600n, [], { value: 20_600n }]]);
});

test('buying stops before the wallet opens if the price has risen', async () => {
  const sent = fakeContract({ quote: async () => 20_601n });
  await assert.rejects(buy(), /The price rose/);
  assert.deepEqual(sent, []);
});

test('a purchase sped up in the wallet returns its ticket', async () => {
  const receipt = { status: 1, logs: [{ name: 'TicketPurchased', args: { tokenId: 6n, price: SHOWN } }] };
  fakeContract({ buyTicket: async () => ({ wait: async () => { throw Object.assign(new Error('replaced'), { code: 'TRANSACTION_REPLACED', cancelled: false, receipt }); } }) });
  assert.equal((await buy()).tokenId, '6');
});

test('returning a ticket makes the contract refuse less than the page showed', async () => {
  // The refund may drop after any check made here, so the amount shown has to travel with the transaction.
  const sent = fakeContract();
  assert.equal(await client.refund({ tokenId: '5', refund: 9_000n }), 9_000n);
  assert.deepEqual(sent, [['5', 9_000n]]);
});

test('kept shares are found in cancelled events only', async () => {
  const kept = { 1: 10n, 2: 20n, 3: 0n };
  const sent = fakeContract({
    nextEventId: async () => 4n,
    keptShares: async (id, account) => (assert.equal(account, '0xme'), kept[id]),
    eventInfo: async (id) => ({ name: `Event ${id}`, cancelled: Number(id) !== 1 }),
    claimKeptShare: async (...args) => (sent.push(args), { wait: async () => ({ status: 1, logs: [{ name: 'KeptShareReturned', args: { amount: 20n } }] }) }),
  });
  assert.deepEqual(await client.keptShares('0xme'), { found: [{ eventId: '2', eventName: 'Event 2', amount: 20n }], missed: 0 });
  assert.equal(await client.claimKeptShare('2'), 20n);
  assert.deepEqual(sent, [['2']]);
});

/** A chain with `count` events. Event 10 belongs to an honest organiser, all the others to a hostile one. */
function crowdedChain(count, change = () => ({})) {
  const read = [];
  fakeContract({
    nextEventId: async () => BigInt(count + 1),
    // defineProperties, because spreading `change` would call its getters.
    eventInfo: async (id) => Object.defineProperties({
      name: `Event ${id}`, organiser: Number(id) === 10 ? '0xHONEST' : '0xSPAM', startTime: 1n, endTime: 2n, maxPerWallet: 4n, cancelled: false, vipRoot: '0x0', metadataURI: '',
    }, Object.getOwnPropertyDescriptors(change(Number(id)))),
    tierInfo: async (id) => (read.push(Number(id)), { supply: 0n }),
  });
  return { read };
}

test('50 new events cannot hide the older ones', async () => {
  const { read } = crowdedChain(120);
  const ids = (page) => page.events.map((event) => Number(event.id));
  const first = await client.listEvents();
  assert.deepEqual([ids(first)[0], ids(first).at(-1)], [120, 71]);
  const second = await client.listEvents(first.older);
  const third = await client.listEvents(second.older);
  assert.deepEqual([ids(third)[0], ids(third).at(-1), third.older], [20, 1, null]);

  read.length = 0;
  assert.deepEqual((await client.myEvents('0xhonest')).found.map((event) => event.id), ['10']);
  assert.deepEqual(new Set(read), new Set([10]), 'only the own events are loaded in full');
});

const noAnswer = () => { throw Object.assign(new Error('from ethers'), { code: 'TIMEOUT' }); };

test('events that cannot be read do not hide the own ones', async () => {
  crowdedChain(120, (id) => (id === 60 || id === 5 ? noAnswer() : {}));
  const { found, missed } = await client.myEvents('0xhonest');
  assert.deepEqual(found.map((event) => event.id), ['10']);
  assert.equal(missed, 2);
});

test('a read that fails once is tried again', async () => {
  const failed = new Set();
  crowdedChain(60, (id) => (failed.has(id) ? {} : (failed.add(id), noAnswer())));
  assert.equal((await client.myEvents('0xhonest')).missed, 0);
  failed.clear();
  assert.equal((await client.listEvents()).events.length, 50);
});

test('an outage is an error, not an empty list', async () => {
  crowdedChain(120, noAnswer);
  await assert.rejects(client.myEvents('0xhonest'), { code: 'TIMEOUT' });
  fakeContract({ nextEventId: async () => noAnswer() });
  await assert.rejects(client.myEvents('0xhonest'), { code: 'TIMEOUT' });
});

/** A wallet with `count` tickets for event 1. `ticketInfo` replaces the answer for a ticket; `peak()` is the most reads at once. */
function floodedWallet(count, ticketInfo = async () => ({ eventId: 1n, tier: 0n, used: false, paid: 5n })) {
  let open = 0;
  let peak = 0;
  crowdedChain(1);
  for (const [name, answer] of Object.entries({
    balanceOf: async () => BigInt(count),
    tokenOfOwnerByIndex: async (_account, index) => BigInt(1_000 + index),
    ticketInfo,
    refundQuote: async () => 4n,
  })) {
    contract[name] = async (...args) => {
      peak = Math.max(peak, ++open);
      await new Promise(setImmediate);
      open -= 1;
      return answer(...args);
    };
  }
  return { peak: () => peak };
}

test('a wallet flooded with tickets is read in groups, oldest ticket first', async () => {
  const { peak } = floodedWallet(230);
  const { found, missed } = await client.myTickets('0xme');
  assert.deepEqual([found.length, found[0].tokenId, found.at(-1).tokenId, missed], [230, '1000', '1229', 0]);
  assert.ok(peak() <= 100, `${peak()} reads at once`);
});

test('a ticket that cannot be read does not hide the others', async () => {
  floodedWallet(60, async (id) => (id === 1_007n ? noAnswer() : { eventId: 1n, tier: 0n, used: false, paid: 5n }));
  const { found, missed } = await client.myTickets('0xme');
  assert.deepEqual([found.length, missed], [59, 1]);
  floodedWallet(3, async () => noAnswer());
  await assert.rejects(client.myTickets('0xme'), { code: 'TIMEOUT' });
});

test('an event that fails to load once does not cost its other tickets', async () => {
  floodedWallet(60);
  const { eventInfo } = contract;
  let failures = 2; // the first read and its retry
  contract.eventInfo = async (id) => (failures-- > 0 ? noAnswer() : eventInfo(id));
  assert.ok((await client.myTickets('0xme')).found.length >= 10, 'the second group reads the event again');
});

test('a node that never answers counts as failed after 10 seconds, not after 5 minutes', () => {
  assert.equal(nodes[0].timeout, 10_000);
});

test('older events are offered from the 51st on', async () => {
  crowdedChain(50);
  assert.equal((await client.listEvents()).older, null);
  crowdedChain(51);
  assert.equal((await client.listEvents()).older, 1);
});

test('the address of the door server is asked for once', async (t) => {
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async () => (asked++, Response.json({ relayAddress: '0xrelay' })));
  fakeContract({ canCheckIn: async (id) => id === '1' });
  const fresh = createLiveClient();
  assert.deepEqual(await Promise.all([fresh.doorServer('1'), fresh.doorServer('2')]), [{ address: '0xrelay', authorised: true }, { address: '0xrelay', authorised: false }]);
  assert.equal(asked, 1);
});

test('an event whose name is not valid text does not take the others down', async () => {
  // Names are any bytes on chain, and ethers throws when it cannot read them.
  crowdedChain(3, (id) => (id === 2 ? { get name() { throw new Error('invalid codepoint'); } } : {}));
  const { events } = await client.listEvents();
  assert.deepEqual(events.map((event) => event.name), ['Event 3', 'Event 2 (its name cannot be read)', 'Event 1']);
});

test('a dead IPFS address or a silent server does not hold up the events', { timeout: 2_000 }, async (t) => {
  crowdedChain(3, () => ({ metadataURI: 'ipfs://dead' }));
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const { events } = await client.listEvents();
  assert.equal(events.length, 3);
  assert.equal((await client.getEvent('1')).name, 'Event 1');
});

test('the event list takes its descriptions from one request to the server, or else from IPFS', async (t) => {
  crowdedChain(3, (id) => ({ metadataURI: `ipfs://${id}` }));
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/api/events')) return Response.json({ events: [{ id: '3', metadata: { venue: 'Hall' } }] });
    return Response.json({ venue: 'Garden', description: 7 });
  });
  const fresh = createLiveClient();
  const { events } = await fresh.listEvents();
  assert.deepEqual(await Promise.all(events.map(fresh.listedMetadata)), [{ venue: 'Hall' }, { venue: 'Garden', description: '' }, { venue: 'Garden', description: '' }]);
  assert.deepEqual(urls, ['http://api.test/api/events', 'https://gateway.test/2', 'https://gateway.test/1'], 'the server is asked once');
});

test('other pages ask the server for one description, and only once', async (t) => {
  crowdedChain(3, (id) => ({ metadataURI: `ipfs://${id}` }));
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/3')) return Response.json({ id: '3', metadata: { venue: 'Hall' } });
    return String(url).startsWith('http://api') ? Response.json({ error: {} }, { status: 404 }) : Response.json({ venue: 'Garden' });
  });
  const fresh = createLiveClient();
  const [indexed, other] = [await fresh.getEvent('3'), await fresh.getEvent('2')];
  // As on My tickets, where many tickets can belong to one event.
  assert.deepEqual(await Promise.all([indexed, indexed, indexed].map(fresh.metadata)), Array(3).fill({ venue: 'Hall' }));
  assert.deepEqual(await fresh.metadata(other), { venue: 'Garden', description: '' });
  assert.deepEqual(urls, ['http://api.test/api/events/3', 'http://api.test/api/events/2', 'https://gateway.test/2']);
});

test('a scan tells the server which event the door is for', async (t) => {
  const answers = { '/api/auth/nonce': { nonce: 'n', message: 'm' }, '/api/auth/verify': { address: `0x${'ab'.repeat(20)}`, token: 't', expiresAt: 9e9 }, '/api/checkin/verify': { status: 'admitted' } };
  const sent = {};
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const { pathname } = new URL(url);
    sent[pathname] = JSON.parse(body);
    return Response.json(answers[pathname]);
  });
  assert.equal((await client.checkIn('3', 'BF1.code')).status, 'admitted');
  assert.deepEqual(sent['/api/checkin/verify'], { eventId: '3', code: 'BF1.code' });
});

test('only an answer about the guest is a refusal', async (t) => {
  let answer;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/nonce')) return Response.json({ nonce: 'n', message: 'm' });
    if (url.endsWith('/auth/verify')) return Response.json({ address: `0x${'ab'.repeat(20)}`, token: 't', expiresAt: 9e9 });
    return answer();
  });
  const failure = (status, code) => () => Response.json({ error: { code, message: `Text of ${code}` } }, { status });
  for (const [status, code] of [[409, 'already_used'], [422, 'wrong_event'], [410, 'code_expired'], [403, 'not_holder']]) {
    answer = failure(status, code);
    assert.deepEqual(await client.checkIn('3', 'BF1.code'), { status: 'refused', message: `Text of ${code}` });
  }
  // Nobody checked these guests. The last three are a login page of the venue's Wi-Fi.
  const unchecked = {
    busy: failure(429, 'rate_limited'),
    'server error': failure(500, 'internal'),
    'chain error': failure(502, 'chain_rejected'),
    'signed out': failure(401, 'sign_in_required'),
    'another scan is running': failure(409, 'in_progress'),
    'staff not authorised': failure(403, 'not_scanner'),
    'server not authorised': failure(409, 'relay_not_authorised'),
    'no answer': () => Promise.reject(new TypeError('fetch failed')),
    'portal, 200': () => new Response('<html>Log in</html>'),
    'portal, 403': () => new Response('<html>Log in</html>', { status: 403 }),
    'portal, 511': () => new Response('<html>Log in</html>', { status: 511 }),
  };
  for (const [name, reply] of Object.entries(unchecked)) {
    answer = reply;
    await assert.rejects(client.checkIn('3', 'BF1.code'), (error) => error instanceof AppError && Boolean(error.message), name);
  }
});

test("an event page shows the contract's price, because this device's clock may be wrong", async () => {
  const startTime = BigInt(Math.floor(Date.now() / 1000)) + 20n * 86_400n;
  const tier = { basePrice: 20_000n, floorPrice: 0n, capPrice: 90_000n, supply: 100n, sold: 50n };
  fakeContract({
    eventInfo: async () => ({ name: 'Party', organiser: '0xAB', startTime, endTime: startTime + 60n, maxPerWallet: 4n, cancelled: false, vipRoot: '0x0', metadataURI: '' }),
    tierInfo: async (_id, id) => (id === 0 ? tier : { ...tier, supply: 0n }),
    quote: async () => 21_999n,
  });
  const event = await client.getEvent('1');
  assert.equal(currentPrice(event, event.tiers.general), 21_999n);
  assert.equal(event.tiers.vip, null);
});
