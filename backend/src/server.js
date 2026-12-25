import { randomBytes } from 'node:crypto';
import { createApp } from './app.js';
import { createChain } from './chain.js';
import { loadConfig } from './config.js';
import { createIpfs } from './ipfs.js';
import { createAuthService } from './services/auth.js';
import { createCheckInService } from './services/checkin.js';
import { createEventService } from './services/events.js';
import { createSessions } from './session.js';

const write = (level, message, details = {}) =>
  console[level](JSON.stringify({ time: new Date().toISOString(), level, message, ...details }));
const log = {
  info: (message, details) => write('info', message, details),
  error: (message, details) => write('error', message, details),
};

const now = () => Math.floor(Date.now() / 1000);
const randomHex = (bytes) => randomBytes(bytes).toString('hex');

async function main() {
  const config = loadConfig(process.env);
  const chain = await createChain({ ...config, log });
  const store =
    config.store === 'firestore'
      ? (await import('./stores/firestore.js')).createFirestoreStore({ now })
      : (await import('./stores/memory.js')).createMemoryStore({ now });
  const sessions = createSessions({ secret: config.sessionSecret, now });
  const ipfs = createIpfs({ jwt: config.pinataJwt, gateway: config.ipfsGateway, log });

  const services = {
    relayAddress: chain.relayAddress,
    auth: createAuthService({ store, chain, sessions, randomHex, now, origin: config.corsOrigins[0], chainId: config.chainId }),
    checkIn: createCheckInService({ store, chain, randomHex, now, doorCodeTtl: config.doorCodeTtl, log }),
    events: createEventService({ store, chain, ipfs, now }),
  };
  const app = createApp({ services, sessions, corsOrigins: config.corsOrigins, trustProxy: config.trustProxy, log });

  const server = app.listen(config.port, config.host, () => {
    const { address, port } = server.address();
    log.info('listening', { host: address, port, chainId: config.chainId, contract: config.contractAddress, relay: chain.relayAddress, store: config.store });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
}

main().catch((error) => {
  // The long form of an ethers error contains the RPC URL, which often holds an API key.
  log.error('startup failed', { error: error.shortMessage ?? error.message });
  process.exit(1);
});
