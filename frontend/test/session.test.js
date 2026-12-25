import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register('./stubs/hooks.js', import.meta.url);

const ALICE = `0x${'a1'.repeat(20)}`;
const BOB = `0x${'b0'.repeat(20)}`;
const signer = (address) => ({ getAddress: async () => address, signMessage: async () => '0xsigned' });

let visits = 0; // makes each import below a new module instance, like a reloaded page

/** A tab with its own storage. `load()` opens the page in it; `signIns` counts sign-ins and `status` answers other requests. */
function openTab(t, { storage = new Map(), lifetime = 1_000 } = {}) {
  const tab = { signIns: 0, status: 200, storage };
  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  t.after(() => delete globalThis.sessionStorage);
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    if (url.endsWith('/nonce')) return Response.json({ nonce: 'n', message: 'm' });
    if (!url.endsWith('/auth/verify')) return Response.json({ token: headers.authorization }, { status: tab.status });
    tab.signIns += 1;
    const { address } = JSON.parse(body);
    return Response.json({ address, token: `${address}-${tab.signIns}`, expiresAt: Date.now() / 1000 + lifetime });
  });
  tab.load = () => import(`../src/lib/api.js?visit=${(visits += 1)}`);
  return tab;
}
const scan = (api, address) => api.signedRequest(signer(address), 'POST', '/api/checkin/verify', {});

test('reloading the page needs no new sign-in', async (t) => {
  const tab = openTab(t);
  await scan(await tab.load(), ALICE);
  assert.deepEqual(await scan(await tab.load(), ALICE), { token: `Bearer ${ALICE}-1` });
  assert.equal(tab.signIns, 1);
});

test('a kept session is not used for another wallet, and is dropped', async (t) => {
  const tab = openTab(t);
  await scan(await tab.load(), ALICE);
  const page = await tab.load();
  assert.deepEqual(await scan(page, BOB), { token: `Bearer ${BOB}-2` });
  await scan(page, ALICE);
  assert.equal(tab.signIns, 3);
});

test('an expired session is dropped', async (t) => {
  const tab = openTab(t, { lifetime: 20 }); // sessions are renewed 30 seconds before they end
  await scan(await tab.load(), ALICE);
  await scan(await tab.load(), ALICE);
  assert.equal(tab.signIns, 2);
});

test('signing out and a 401 remove the session from the tab', async (t) => {
  const tab = openTab(t);
  const page = await tab.load();
  await scan(page, ALICE);
  assert.equal(tab.storage.size, 1);
  page.signOut();
  assert.equal(tab.storage.size, 0);

  await scan(page, ALICE);
  tab.status = 401;
  await assert.rejects(scan(page, ALICE));
  assert.equal(tab.storage.size, 0);
});

test('signing in works where the browser blocks storage or holds something else', async (t) => {
  const tab = openTab(t);
  globalThis.sessionStorage = new Proxy({}, { get() { throw new Error('blocked'); } });
  const page = await tab.load();
  await scan(page, ALICE);
  await scan(page, ALICE);
  assert.equal(tab.signIns, 1, 'the page itself still remembers it');

  for (const junk of ['{', 'null', '7', '{}']) {
    const other = openTab(t, { storage: new Map([['blockfest-session', junk]]) });
    await scan(await other.load(), ALICE);
    assert.equal(other.signIns, 1, junk);
  }
});
