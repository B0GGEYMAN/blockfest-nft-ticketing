import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

// Checks that the live client uses the guards tested in tickets.test.js and receipt.test.js.
register('./stubs/hooks.js', import.meta.url);
globalThis.ethereum = {};
const { contract } = await import('ethers');
const { createLiveClient } = await import('../src/lib/liveClient.js');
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
  assert.deepEqual(await client.keptShares('0xme'), [{ eventId: '2', eventName: 'Event 2', amount: 20n }]);
  assert.equal(await client.claimKeptShare('2'), 20n);
  assert.deepEqual(sent, [['2']]);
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
