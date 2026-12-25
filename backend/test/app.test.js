import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { BOB, SCANNER, createHarness } from './helpers.js';

// The real Express app over HTTP. Skipped where its packages are not installed, except in CI.
const app = await import('../src/app.js').catch((error) => {
  if (process.env.CI) throw error;
  return null;
});
const options = { skip: app ? false : 'express is not installed', timeout: 20_000 };

/** Start the app. Every request in these tests comes from one IP address, like all guests on a venue's Wi-Fi. */
async function start(t) {
  const { services, sessions, log } = createHarness();
  const server = app.createApp({ services, sessions, log, corsOrigins: [], trustProxy: 0 }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const send = async (path, init) => {
    const response = await fetch(url + path, init);
    await response.arrayBuffer();
    return response.status;
  };
  const headers = (token) => ({ 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) });
  return {
    signIn: (address) => sessions.issue(address).token,
    browse: () => send('/api/health'),
    /** 400 means that the scan got past the limits, because the code is junk. */
    scan: (token) => send('/api/checkin/verify', { method: 'POST', headers: headers(token), body: '{"eventId":"1","code":"junk"}' }),
  };
}

const times = async (count, action) => {
  for (let i = 0; i < count; i++) await action();
};

test('guests who share the IP address of the door staff cannot block scanning', options, async (t) => {
  const { signIn, browse, scan } = await start(t);
  await times(240, browse);
  assert.equal(await browse(), 429);
  assert.equal(await scan(signIn(SCANNER)), 400);
  assert.equal(await scan(), 429, 'without a session, scans count as anonymous requests');
  assert.equal(await scan(`${signIn(SCANNER)}x`), 429, 'and so do scans with a forged session');
});

test('each wallet has its own limit for scanning', options, async (t) => {
  const { signIn, scan } = await start(t);
  await times(240, () => scan(signIn(BOB)));
  assert.equal(await scan(signIn(BOB)), 429);
  assert.equal(await scan(signIn(SCANNER)), 400);
});
