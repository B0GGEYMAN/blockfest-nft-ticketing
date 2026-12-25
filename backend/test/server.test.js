import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { json } from 'node:stream/consumers';
import test from 'node:test';

// Starts src/server.js as `npm start` does, against a made-up node. Skipped where its packages are not installed, except in CI.
const installed = await Promise.all([import('../src/app.js'), import('../src/chain.js')]).catch((error) => {
  if (process.env.CI) throw error;
  return null;
});
const options = { skip: installed ? false : 'express and ethers are not installed', timeout: 30_000 };

const listen = async (server) => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return server.address().port;
};

/** Start the server with these settings and return the address that it really listens on. */
async function listeningOn(t, env) {
  const node = createServer(async (request, response) => {
    const body = await json(request);
    // Any code will do as the contract, and any 32 bytes as its organiser role.
    const replies = [body].flat().map(({ id, method }) => ({ jsonrpc: '2.0', id, result: method === 'eth_getCode' ? '0x60' : `0x${'0'.repeat(64)}` }));
    response.setHeader('content-type', 'application/json').end(JSON.stringify(Array.isArray(body) ? replies : replies[0]));
  });
  const rpcPort = await listen(node);
  const free = createServer();
  const port = await listen(free);
  await new Promise((done) => free.close(done));

  const { HOST, ...inherited } = process.env;
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: new URL('..', import.meta.url),
    env: {
      ...inherited, PORT: port, RPC_URL: `http://127.0.0.1:${rpcPort}`, CHAIN_ID: 31_337, CONTRACT_ADDRESS: `0x${'11'.repeat(20)}`,
      SCANNER_PRIVATE_KEY: `0x${'33'.repeat(32)}`, SESSION_SECRET: 's'.repeat(32), STORE: 'memory', ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => {
    server.kill();
    node.closeAllConnections();
    node.close();
  });
  for await (const line of createInterface({ input: server.stdout })) {
    const entry = JSON.parse(line);
    if (entry.message === 'listening') return entry.host;
  }
  throw new Error('the server stopped before it was listening');
}

test('the server listens on this machine only by default', options, async (t) => {
  assert.equal(await listeningOn(t, {}), '127.0.0.1');
});

test('the server listens where HOST says', options, async (t) => {
  assert.equal(await listeningOn(t, { HOST: '0.0.0.0' }), '0.0.0.0');
});
