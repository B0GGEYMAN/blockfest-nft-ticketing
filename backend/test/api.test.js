import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { createIpfs } from '../src/ipfs.js';
import { toErrorResponse } from '../src/routes.js';
import { ALICE, BOB, ORGANISER, createHarness, sign } from './helpers.js';

const signIn = async (h, who, signer = who) => {
  const { body } = await h.call('post', '/api/auth/nonce', { body: { address: who } });
  const request = { address: who, nonce: body.nonce, signature: sign(signer, body.message) };
  return { message: body.message, request, result: await h.call('post', '/api/auth/verify', { body: request }) };
};

test('signing in returns a session for the signing wallet', async () => {
  const h = createHarness();
  const { message, result } = await signIn(h, ALICE);
  assert.match(message, /^blockfest\.example wants you to sign in with your Ethereum account:\n0x/);
  assert.match(message, /Chain ID: 11155111/);
  assert.equal(h.sessions.read(result.body.token).address, ALICE);
});

test('sign-in rejects another signer, a reused nonce and an expired nonce', async () => {
  const h = createHarness();
  assert.equal((await signIn(h, ALICE, BOB)).result.status, 401);

  const { request } = await signIn(h, ALICE);
  assert.equal((await h.call('post', '/api/auth/verify', { body: request })).status, 401);

  const { body } = await h.call('post', '/api/auth/nonce', { body: { address: ALICE } });
  h.clock.now += 301;
  const late = { address: ALICE, nonce: body.nonce, signature: sign(ALICE, body.message) };
  assert.equal((await h.call('post', '/api/auth/verify', { body: late })).status, 401);
});

test('session tokens expire and cannot be forged', () => {
  const h = createHarness();
  const { token } = h.sessions.issue(ALICE);
  const [, mac] = token.split('.');
  const forged = `${Buffer.from(JSON.stringify({ address: BOB, expiresAt: 9e12 })).toString('base64url')}.${mac}`;
  assert.equal(h.sessions.read(forged), null);
  for (const junk of [undefined, '', '.', 'a.b', `${token}.x`]) assert.equal(h.sessions.read(junk), null);
  // Doors open 12 hours before the start, and guests on the same network can block a second sign-in.
  h.clock.now += 12 * 3_600 - 1;
  assert.equal(h.sessions.read(token).address, ALICE);
  h.clock.now += 1;
  assert.equal(h.sessions.read(token), null);
});

test('only the organiser can index an event', async () => {
  const h = createHarness();
  const sync = (as, id = '1') => h.call('post', '/api/events/:id/sync', { params: { id }, as });
  assert.equal((await sync(null)).status, 401);
  assert.equal((await sync(ALICE)).status, 403);
  assert.equal((await sync(ORGANISER, '55')).status, 404);
  assert.equal((await sync(ORGANISER)).body.metadata.venue, 'Main Block');
  const { body } = await h.call('get', '/api/events');
  assert.deepEqual(body.events.map((e) => e.name), ['Block Party']);
  assert.equal((await h.call('get', '/api/events/:id', { params: { id: '1' } })).body.organiser, ORGANISER);
  assert.equal((await h.call('get', '/api/events/:id', { params: { id: '2' } })).status, 404);
});

test('VIP proofs go only to listed wallets, and only once the root is on chain', async () => {
  const h = createHarness();
  const proof = (as) => h.call('get', '/api/events/:id/vip-proof', { params: { id: '1' }, as });
  const put = (as, addresses) => h.call('put', '/api/events/:id/vip-list', { params: { id: '1' }, as, body: { addresses } });

  assert.equal((await proof(ALICE)).status, 403);
  assert.equal((await put(ALICE, [ALICE])).status, 403);
  assert.equal((await put(ORGANISER, ['0x12'])).status, 400);
  const { body } = await put(ORGANISER, [ALICE, ORGANISER, ALICE]);
  assert.equal(body.size, 2);
  assert.equal((await proof(ALICE)).body.error.code, 'list_not_published');
  h.chain.events[1].vipRoot = body.root;
  assert.equal((await proof(ALICE)).body.proof.length, 1);
  assert.equal((await proof(BOB)).body.error.code, 'not_on_list');
});

test('an unpublished new VIP list does not block the published one', async () => {
  const h = createHarness();
  const proof = (as) => h.call('get', '/api/events/:id/vip-proof', { params: { id: '1' }, as });
  const put = async (addresses) => (await h.call('put', '/api/events/:id/vip-list', { params: { id: '1' }, as: ORGANISER, body: { addresses } })).body.root;

  h.chain.events[1].vipRoot = await put([ALICE, ORGANISER]);
  // The organiser uploads a list and declines the transaction, twice.
  await put([BOB]);
  const latest = await put([BOB, ORGANISER]);
  assert.equal((await proof(ALICE)).status, 200);
  assert.equal((await proof(BOB)).body.error.code, 'not_on_list');

  h.chain.events[1].vipRoot = latest;
  assert.equal((await proof(BOB)).status, 200);
  assert.equal((await proof(ALICE)).body.error.code, 'not_on_list');
});

test('a VIP list whose transaction is on its way survives the next upload', async () => {
  const h = createHarness();
  const proof = async (as) => (await h.call('get', '/api/events/:id/vip-proof', { params: { id: '1' }, as })).status;
  const put = async (addresses) => (await h.call('put', '/api/events/:id/vip-list', { params: { id: '1' }, as: ORGANISER, body: { addresses } })).body.root;

  h.chain.events[1].vipRoot = await put([ALICE]);
  const onItsWay = await put([BOB]);
  await put([ORGANISER]);
  await put([ORGANISER]); // the same list again, as after a declined transaction
  assert.equal(await proof(ALICE), 200);
  h.chain.events[1].vipRoot = onItsWay;
  assert.equal(await proof(BOB), 200);
});

test('repeated proof requests do not hash the whole VIP list again', async () => {
  const h = createHarness();
  const members = Array.from({ length: 200 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, '0')}`);
  const { body } = await h.call('put', '/api/events/:id/vip-list', { params: { id: '1' }, as: ORGANISER, body: { addresses: members } });
  h.chain.events[1].vipRoot = body.root;
  let hashed = 0;
  const { vipLeaf } = h.chain;
  h.chain.vipLeaf = (...args) => (hashed++, vipLeaf(...args));
  for (const as of [members[0], members[1], members[199], BOB]) await h.call('get', '/api/events/:id/vip-proof', { params: { id: '1' }, as });
  assert.ok(hashed <= members.length, `${hashed} leaves hashed for 4 requests`);
});

test('metadata is validated and pinned for organisers only', async () => {
  const h = createHarness();
  const pin = (as, body) => h.call('post', '/api/metadata', { as, body });
  assert.equal((await pin(ALICE, { name: 'X' })).status, 403);
  assert.equal((await pin(ORGANISER, { name: '  ' })).status, 400);
  assert.equal((await pin(ORGANISER, { name: 'X', image: 'javascript:alert(1)' })).status, 400);
  assert.equal((await pin(ORGANISER, { name: ' Fest ', venue: 'Hall', extra: 1 })).body.uri, 'ipfs://pinned');
  assert.deepEqual(h.ipfs.pinned, [{ name: 'Fest', description: '', venue: 'Hall' }]);
});

const log = { error() {} };
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';

test('pinning sends the key as a bearer token and hides upstream failures', async () => {
  let seen;
  const ok = createIpfs({ jwt: 'key', gateway: 'https://gw.example/ipfs/', log, fetch: async (url, init) => ((seen = { url, ...init }), Response.json({ IpfsHash: CID })) });
  assert.equal(await ok.pinJson({ name: 'Fest' }), `ipfs://${CID}`);
  assert.equal(seen.headers.authorization, 'Bearer key');
  assert.deepEqual(JSON.parse(seen.body).pinataContent, { name: 'Fest' });

  const down = createIpfs({ jwt: 'key', gateway: 'https://gw.example/ipfs/', log, fetch: async () => new Response('secret detail', { status: 500 }) });
  await assert.rejects(down.pinJson({ name: 'Fest' }), (e) => e.code === 'pinning_failed' && !e.message.includes('secret'));
  await assert.rejects(createIpfs({ jwt: '', log }).pinJson({}), { code: 'pinning_not_configured' });
});

test('metadata is fetched only from the IPFS gateway', async () => {
  const urls = [];
  const ipfs = createIpfs({ jwt: '', gateway: 'https://gw.example/ipfs/', log, fetch: async (url) => (urls.push(String(url)), Response.json({ name: 'Fest' })) });
  assert.equal((await ipfs.fetchMetadata(`ipfs://${CID}/1.json`)).name, 'Fest');
  for (const uri of ['http://169.254.169.254/', 'https://example.com/x.json', `ipfs://${CID}/../../etc`, 'ipfs://x', '']) {
    assert.equal(await ipfs.fetchMetadata(uri), null, uri);
  }
  assert.deepEqual(urls, [`https://gw.example/ipfs/${CID}/1.json`]);
});

test('oversized metadata is abandoned, even when the gateway does not announce its size', { timeout: 5_000 }, async () => {
  let sent = 0;
  const endless = () => new Response(new ReadableStream({
    pull(controller) {
      sent += 16_384;
      if (sent > 50_000_000) return controller.close();
      controller.enqueue(new Uint8Array(16_384).fill(32));
    },
  }));
  const ipfs = createIpfs({ jwt: '', gateway: 'https://gw.example/ipfs/', log, fetch: async () => endless() });
  assert.equal(await ipfs.fetchMetadata(`ipfs://${CID}`), null);
  assert.ok(sent < 200_000, `read ${sent} bytes`);
});

test('configuration errors are reported together and never echo secrets', () => {
  assert.throws(() => loadConfig({ SCANNER_PRIVATE_KEY: 'hunter2', SESSION_SECRET: 'short', CORS_ORIGINS: '*', IPFS_GATEWAY: 'https://gw.example/ipfs' }), (error) => {
    for (const name of ['IPFS_GATEWAY', 'CORS_ORIGINS', 'SESSION_SECRET', 'RPC_URL', 'CONTRACT_ADDRESS', 'SCANNER_PRIVATE_KEY']) assert.match(error.message, new RegExp(name));
    return !error.message.includes('hunter2');
  });
});

test('the server is reachable from this machine only, unless HOST says otherwise', () => {
  const env = { SESSION_SECRET: 'x'.repeat(32), RPC_URL: 'https://rpc.example', CONTRACT_ADDRESS: ALICE, SCANNER_PRIVATE_KEY: `0x${'1'.repeat(64)}` };
  assert.equal(loadConfig(env).host, '127.0.0.1');
  assert.equal(loadConfig({ ...env, HOST: '0.0.0.0' }).host, '0.0.0.0');
  assert.equal(loadConfig(env).chainId, 11_155_111);
});

test('unexpected errors do not leak details', () => {
  const { status, body } = toErrorResponse(new Error('RPC https://node/secret-key failed'), log);
  assert.equal(status, 500);
  assert.ok(!JSON.stringify(body).includes('secret-key'));
});

test('errors that blame the request keep their status', () => {
  // Express reports a badly encoded path such as /api/events/%E0%A4%A like this.
  const badPath = Object.assign(new URIError("Failed to decode param '%E0%A4%A'"), { status: 400 });
  assert.equal(toErrorResponse(badPath, log).status, 400);
  const badCharset = Object.assign(new Error('unsupported charset'), { status: 415, type: 'charset.unsupported' });
  assert.equal(toErrorResponse(badCharset, log).status, 415);
  const upstream = Object.assign(new Error('secret-key'), { status: 503 });
  assert.equal(toErrorResponse(upstream, log).status, 500);
});
