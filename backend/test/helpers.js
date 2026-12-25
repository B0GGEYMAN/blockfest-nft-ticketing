import { createHash } from 'node:crypto';
import { createMemoryStore } from '../src/stores/memory.js';
import { createSessions } from '../src/session.js';
import { createAuthService } from '../src/services/auth.js';
import { createCheckInService } from '../src/services/checkin.js';
import { createEventService } from '../src/services/events.js';
import { createRoutes, requireSession, toErrorResponse } from '../src/routes.js';

export const ALICE = `0x${'a1'.repeat(20)}`;
export const BOB = `0x${'b0'.repeat(20)}`;
export const ORGANISER = `0x${'0c'.repeat(20)}`;
export const SCANNER = `0x${'5c'.repeat(20)}`;
export const RELAY = `0x${'7e'.repeat(20)}`;

const sha = (text) => `0x${createHash('sha256').update(text).digest('hex')}`;
/** Fake wallet signature: enough for the fake chain below to tell who signed what. */
export const sign = (who, content) => `${sha(`${who}|${JSON.stringify(content)}`)}${'00'.repeat(33)}`;
export const checkInMessage = ({ eventId, tokenId, holder, nonce, expiresAt }) => ({ eventId, tokenId, holder, nonce, expiresAt });

/** The API with a controllable clock and an in-memory stand-in for the chain. */
export function createHarness() {
  const clock = { now: 2_000_000_000 };
  const now = () => clock.now;
  const wallets = [ALICE, BOB, ORGANISER, SCANNER];
  const recover = (content, signature) => wallets.find((who) => sign(who, content) === signature) ?? null;

  const chain = {
    relayAddress: RELAY,
    submitted: [],
    outcome: { confirmed: true },
    scanners: new Set([`1:${SCANNER}`, `1:${RELAY}`]),
    events: {
      1: { organiser: ORGANISER, startTime: clock.now + 3_600, endTime: clock.now + 20_000, cancelled: false, vipRoot: `0x${'0'.repeat(64)}`, name: 'Block Party', metadataURI: 'ipfs://x' },
    },
    tickets: {
      7: { owner: ALICE, eventId: '1', tier: 'general', used: false },
      8: { owner: ALICE, eventId: '1', tier: 'vip', used: false },
    },
    checksumAddress: (address) => address,
    recoverMessageSigner: recover,
    recoverCheckInSigner: recover,
    vipLeaf: (eventId, account) => sha(`leaf:${eventId}:${account}`),
    hashPair: (a, b) => sha(a + b),
    readEvent: async (id) => chain.events[id] ?? null,
    readTicket: async (id) => (chain.tickets[id] ? { ...chain.tickets[id] } : null),
    canCheckIn: async (eventId, account) => chain.scanners.has(`${eventId}:${account}`),
    isOrganiser: async (account) => account === ORGANISER,
    async checkIn(tokenId) {
      chain.submitted.push(tokenId);
      if (chain.outcome.error) throw new Error(chain.outcome.error);
      if (chain.outcome.confirmed) chain.tickets[tokenId].used = true;
      return { hash: sha(`tx${tokenId}`), confirmed: chain.outcome.confirmed };
    },
  };

  const log = { info() {}, error() {} };
  const store = createMemoryStore({ now });
  const sessions = createSessions({ secret: 's'.repeat(32), now });
  let counter = 0;
  const randomHex = (bytes) => (++counter).toString(16).padStart(bytes * 2, '0');
  const ipfs = { pinned: [], async pinJson(doc) { ipfs.pinned.push(doc); return 'ipfs://pinned'; }, fetchMetadata: async () => ({ venue: 'Main Block' }) };

  const services = {
    relayAddress: RELAY,
    auth: createAuthService({ store, chain, sessions, randomHex, now, origin: 'https://blockfest.example', chainId: 11_155_111 }),
    checkIn: createCheckInService({ store, chain, randomHex, now, doorCodeTtl: 60, log }),
    events: createEventService({ store, chain, ipfs, now }),
  };
  const routes = createRoutes(services);

  /** Call an endpoint the way app.js does, including session and error handling. */
  async function call(method, path, { body, as, params = {} } = {}) {
    const route = routes.find((r) => r.method === method && r.path === path);
    try {
      const session = requireSession(route, as && `Bearer ${sessions.issue(as).token}`, sessions);
      return { status: 200, body: await route.handle({ params, body, session }) };
    } catch (error) {
      return toErrorResponse(error, log);
    }
  }

  return { call, chain, clock, store, sessions, ipfs, services, log };
}
