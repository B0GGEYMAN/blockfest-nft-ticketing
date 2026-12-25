import { decodeDoorCode, encodeDoorCode } from '../../../shared/checkin.js';
import { CHECK_IN_LEAD, SETTLEMENT_DELAY, refundBps, ticketPrice } from '../../../shared/pricing.js';
import { AppError } from './errors.js';
import { nowSeconds, parseEth } from './format.js';
import { tierById } from './tickets.js';

// A stand-in for liveClient.js that lives in this tab only. It follows the contract's price, refund and
// cancellation rules but has no blockchain, no signatures and no money. The app labels it as a demo on every page.

const ACCOUNT = '0xde30000000000000000000000000000000000001';
const OTHER = '0xde30000000000000000000000000000000000002';
const DAY = 86_400;

const pause = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (bytes) => `0x${[...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
const tier = (base, floor, cap, supply, sold) => ({ base: parseEth(base), floor: parseEth(floor), cap: parseEth(cap), supply: BigInt(supply), sold: BigInt(sold) });

function sampleEvents() {
  const now = nowSeconds();
  const event = (id, name, startsIn, hours, venue, description, tiers, extra) => ({
    id, name, organiser: OTHER, startTime: now + startsIn, endTime: now + startsIn + hours * 3_600, maxPerWallet: 4,
    cancelled: false, vipListPublished: true, metadata: { venue, description }, tiers, ...extra,
  });
  return [
    event('1', 'Rooftop Rhythms', 41 * DAY, 6, 'Terrace, Block C', 'Six student bands, one long evening and a view over the whole campus. Bring a jacket.',
      { general: tier('0.02', '0.012', '0.04', 400, 96), vip: tier('0.06', '0.05', '0.1', 40, 11) }),
    event('2', 'Midnight Hack Carnival', 12 * DAY, 20, 'Innovation Hall', 'Build something odd overnight. Food stalls stay open until sunrise, and judging starts at noon.',
      { general: tier('0.01', '0.008', '0.018', 250, 187), vip: null }, { organiser: ACCOUNT }),
    event('3', 'Street Food & Synths', 5 * 3_600, 7, 'North Gate Lane', 'Forty stalls and a modular synth stage. Doors are open now, so this is the event to try the door code with.',
      { general: tier('0.015', '0.01', '0.03', 600, 600), vip: tier('0.05', '0.04', '0.08', 30, 22) }, { organiser: ACCOUNT }),
    event('4', 'Open Air Cinema', 20 * DAY, 4, 'Cricket ground', 'Called off because the ground is being relaid.',
      { general: tier('0.008', '0.006', '0.012', 300, 41), vip: null }, { cancelled: true }),
  ];
}

export function createDemoClient() {
  const events = sampleEvents();
  const find = (id) => events.find((event) => event.id === String(id));
  const tickets = [
    { tokenId: '1042', eventId: '3', tierId: 0, paid: parseEth('0.0171'), used: false },
    { tokenId: '877', eventId: '1', tierId: 1, paid: parseEth('0.0512'), used: false },
    { tokenId: '903', eventId: '4', tierId: 0, paid: parseEth('0.0064'), used: false },
  ];
  const escrow = new Map([['2', parseEth('1.713')], ['3', parseEth('10.42')]]);
  const kept = new Map([['4', parseEth('0.0026')]]); // given up by returning tickets early
  const challenges = new Set();
  const scanners = new Set();
  let credit = 0n;
  let connected = false;
  let nextToken = 1100;
  let notify = () => {};

  const refundable = (ticket) => {
    const event = find(ticket.eventId);
    if (ticket.used && !event.cancelled) return 0n;
    return (ticket.paid * (event.cancelled ? 10_000n : refundBps(BigInt(event.startTime), BigInt(nowSeconds())))) / 10_000n;
  };
  const stage = async (onStage) => {
    onStage?.('Demo: pretending to confirm');
    await pause();
  };

  const client = {
    demo: true,
    hasWallet: true,
    async connect() {
      connected = true;
      notify();
    },
    walletState: async () => ({ account: connected ? ACCOUNT : null, rightNetwork: true }),
    watchWallet(onChange) {
      notify = onChange;
      return () => {};
    },
    async switchNetwork() {},

    async listEvents() {
      await pause(250);
      return { events: structuredClone(events), older: null };
    },
    myEvents: async (account) => ({ found: structuredClone(events.filter((event) => event.organiser === account)), missed: 0 }),
    listedMetadata: async ({ id }) => find(id).metadata,
    metadata: async ({ id }) => find(id).metadata,
    async getEvent(id) {
      if (!find(id)) throw new AppError('There is no event with this number.');
      return structuredClone(find(id));
    },

    async buy({ event: { id }, tier: { key, id: tierId }, onStage }) {
      await stage(onStage);
      const event = find(id);
      const seats = event.tiers[key];
      if (seats.sold >= seats.supply) throw new AppError('That was the last seat, and someone else just took it.');
      const paid = ticketPrice({ ...seats, timeLeft: BigInt(Math.max(0, event.startTime - nowSeconds())) });
      seats.sold += 1n;
      const ticket = { tokenId: String(nextToken++), eventId: id, tierId, paid, used: false };
      tickets.unshift(ticket);
      return { tokenId: ticket.tokenId, price: paid };
    },
    async myTickets() {
      await pause(250);
      return { found: tickets.map((ticket) => ({ ...ticket, event: structuredClone(find(ticket.eventId)), refund: refundable(ticket) })), missed: 0 };
    },
    credits: async () => credit,
    async refund({ tokenId, refund }, onStage) {
      await stage(onStage);
      const ticket = tickets.find((t) => t.tokenId === tokenId);
      const amount = refundable(ticket);
      if (amount < refund) throw new AppError('The refund dropped while this page was open. The ticket was not returned.');
      tickets.splice(tickets.indexOf(ticket), 1);
      credit += amount;
      kept.set(ticket.eventId, (kept.get(ticket.eventId) ?? 0n) + ticket.paid - amount);
      find(ticket.eventId).tiers[tierById(ticket.tierId).key].sold -= 1n;
      return amount;
    },
    async keptShare(eventId) {
      const event = find(eventId);
      const amount = kept.get(eventId);
      return event.cancelled && amount ? { eventId, eventName: event.name, amount } : null;
    },
    keptShares: async () => ({ found: (await Promise.all(events.map(({ id }) => client.keptShare(id)))).filter(Boolean), missed: 0 }),
    async claimKeptShare(eventId, onStage) {
      await stage(onStage);
      const amount = kept.get(eventId);
      kept.delete(eventId);
      credit += amount;
      return amount;
    },
    async withdraw(_account, onStage) {
      await stage(onStage);
      credit = 0n;
    },

    async doorCode(tokenId, holder) {
      await pause(300);
      const ticket = tickets.find((t) => t.tokenId === tokenId);
      if (nowSeconds() < find(ticket.eventId).startTime - Number(CHECK_IN_LEAD)) throw new AppError('Door codes open 12 hours before the event starts.');
      const nonce = hex(32);
      challenges.add(nonce);
      const expiresAt = nowSeconds() + 60;
      // Random bytes in place of a wallet signature.
      return { text: encodeDoorCode({ eventId: ticket.eventId, tokenId, holder, nonce, expiresAt, signature: hex(65) }), expiresAt };
    },
    async checkIn(eventId, text) {
      await pause(400);
      const code = decodeDoorCode(text);
      const refused = (message) => ({ status: 'refused', message });
      if (!code) return refused('This is not a BlockFest door code.');
      if (code.eventId !== eventId) return refused(`This code is for event ${code.eventId}. This door is for event ${eventId}.`);
      if (code.expiresAt <= nowSeconds()) return refused('This code has expired. Ask the guest to refresh it.');
      if (!challenges.delete(code.nonce)) return refused('This code was already scanned. Ask the guest to refresh it.');
      const ticket = tickets.find((t) => t.tokenId === code.tokenId);
      if (!ticket || ticket.used) return refused('This ticket has already been used.');
      ticket.used = true;
      return { status: 'admitted', tokenId: ticket.tokenId, eventName: find(ticket.eventId).name, tier: tierById(ticket.tierId).key, holder: code.holder };
    },

    isOrganiser: async () => true,
    async createEvent({ details, terms }, onStage) {
      await stage(onStage);
      const seats = ({ basePrice, floorPrice, capPrice, supply }) => (supply ? { base: basePrice, floor: floorPrice, cap: capPrice, supply: BigInt(supply), sold: 0n } : null);
      const id = String(events.length + 1);
      events.unshift({
        id, name: details.name, organiser: ACCOUNT, startTime: terms.startTime, endTime: terms.endTime, maxPerWallet: terms.maxPerWallet,
        cancelled: false, vipListPublished: false, metadata: details, tiers: { general: seats(terms.general), vip: seats(terms.vip) },
      });
      return id;
    },
    async publishVipList(eventId, addresses, onStage) {
      await stage(onStage);
      find(eventId).vipListPublished = true;
      return new Set(addresses.map((address) => address.toLowerCase())).size;
    },
    doorServer: async (eventId) => ({ address: OTHER, authorised: scanners.has(eventId) }),
    async setScanner(eventId, address, allowed, onStage) {
      await stage(onStage);
      if (address === OTHER) scanners[allowed ? 'add' : 'delete'](eventId);
    },
    escrow: async (eventId) => escrow.get(eventId) ?? 0n,
    async cancelEvent(eventId, onStage) {
      await stage(onStage);
      find(eventId).cancelled = true;
    },
    async releaseProceeds(eventId, onStage) {
      await stage(onStage);
      const event = find(eventId);
      if (event.cancelled) throw new AppError('This event was cancelled.');
      if (nowSeconds() < event.endTime + Number(SETTLEMENT_DELAY)) throw new AppError('Proceeds unlock 3 days after the event ends.');
      credit += escrow.get(eventId) ?? 0n;
      escrow.delete(eventId);
    },
  };
  return client;
}
