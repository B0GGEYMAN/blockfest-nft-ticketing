import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoClient } from '../src/lib/demoClient.js';

// The demo has no contract, so it has to follow the contract's money rules by itself.

const ME = '0xde30000000000000000000000000000000000001';

test('the demo pays nothing to an organiser who checks everybody in and cancels', async () => {
  const client = createDemoClient();
  const ticket = (await client.myTickets()).found.find((t) => t.event.id === '3'); // doors are open, and we are its organiser
  const { text } = await client.doorCode(ticket.tokenId, ME);
  assert.deepEqual(await client.checkIn('2', text), { status: 'refused', message: 'This code is for event 3. This door is for event 2.' });
  assert.equal((await client.checkIn('3', text)).status, 'admitted');
  await client.cancelEvent('3');
  await assert.rejects(client.releaseProceeds('3'), /cancelled/);
  assert.equal(await client.credits(), 0n);

  const used = (await client.myTickets()).found.find((t) => t.tokenId === ticket.tokenId);
  assert.equal(used.used, true);
  assert.equal(await client.refund(used), ticket.paid);
});

test('the demo gives the rest of the price back when an event is cancelled after an early return', async () => {
  const client = createDemoClient();
  const event = await client.getEvent('2');
  const { tokenId, price } = await client.buy({ event, tier: { key: 'general', id: 0 } });
  const early = await client.refund((await client.myTickets()).found.find((t) => t.tokenId === tokenId));
  assert.ok(early < price);
  const claim = async () => (await client.keptShares()).found.find((share) => share.eventId === '2');
  assert.equal(await claim(), undefined);

  await client.cancelEvent('2');
  assert.equal((await claim()).amount, price - early);
  assert.equal(await client.claimKeptShare('2'), price - early);
  assert.equal(await client.credits(), price);
  assert.equal(await claim(), undefined);
});
