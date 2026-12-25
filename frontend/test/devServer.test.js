import assert from 'node:assert/strict';
import test from 'node:test';

// The real Vite dev server with this project's settings. Skipped where Vite is not installed, except in CI.
const vite = await import('vite').catch((error) => {
  if (process.env.CI) throw error;
  return null;
});

test('the dev server hands out shared code, but no files of the backend', { skip: vite ? false : 'vite is not installed', timeout: 30_000 }, async (t) => {
  const root = new URL('..', import.meta.url).pathname;
  const server = await vite.createServer({ root, logLevel: 'silent', server: { host: '127.0.0.1' }, optimizeDeps: { noDiscovery: true } });
  t.after(() => server.close());
  await server.listen();
  const status = async (file) => (await fetch(`http://127.0.0.1:${server.httpServer.address().port}/@fs${new URL(file, import.meta.url).pathname}`)).status;
  assert.equal(await status('../../shared/abi.js'), 200);
  // Whoever can reach the dev server can ask for this, and a Firebase key file may lie in the same folder.
  assert.equal(await status('../../backend/package.json'), 403);
});
