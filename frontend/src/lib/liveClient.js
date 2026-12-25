import { BrowserProvider, Contract, FetchRequest, JsonRpcProvider, toQuantity } from 'ethers';
import { BLOCKFEST_ABI, TIER } from '../../../shared/abi.js';
import { CHECK_IN_TYPES, checkInDomain, encodeDoorCode } from '../../../shared/checkin.js';
import { request, signOut, signedRequest } from './api.js';
import { config, networkName } from './config.js';
import { AppError } from './errors.js';
import { nowSeconds } from './format.js';
import { minedReceipt } from './receipt.js';
import { TIERS, maxPrice } from './tickets.js';

const GROUP = 50; // events or tickets read at a time, so that a long list does not flood the node

// Answers of the server that say nothing about the guest: another scan is running, or the organiser still has to
// authorise this wallet or the server.
const NOT_THE_GUEST = ['in_progress', 'not_scanner', 'relay_not_authorised'];

/** Text from the chain can be any bytes, and ethers throws on access if they are not valid. Null in that case. */
const textOf = (read) => {
  try {
    return read();
  } catch {
    return null;
  }
};
const nameOf = (info, id) => textOf(() => info.name) ?? `Event ${id} (its name cannot be read)`;

/** Everything the pages do, against the real contract and backend. demoClient.js has the same shape. */
export function createLiveClient() {
  const node = new FetchRequest(config.rpcUrl);
  node.timeout = 10_000; // ethers waits 5 minutes by default
  const provider = new JsonRpcProvider(node, config.chainId, { staticNetwork: true });
  const reader = new Contract(config.contractAddress, BLOCKFEST_ABI, provider);
  const wallet = globalThis.ethereum;

  async function signer() {
    if (!wallet) throw new AppError('No wallet found. Install MetaMask or another browser wallet.');
    const browser = new BrowserProvider(wallet);
    // On another network this address may not be a contract, and the payment would be lost.
    if (Number((await browser.getNetwork()).chainId) !== config.chainId) throw new AppError(`Switch your wallet to ${networkName} first.`);
    return browser.getSigner();
  }

  /** Send a contract transaction, wait for it to be mined and return its receipt. */
  async function send(onStage, method, ...args) {
    const contract = new Contract(config.contractAddress, BLOCKFEST_ABI, await signer());
    // A dry run first: it explains why a call would fail before the wallet opens or any gas is spent.
    await contract[method].staticCall(...args);
    onStage?.('Confirm in your wallet');
    const transaction = await contract[method](...args);
    onStage?.('Waiting for the network');
    return minedReceipt(transaction);
  }

  const tier = (t) =>
    t.supply === 0n ? null : { base: t.basePrice, floor: t.floorPrice, cap: t.capPrice, supply: t.supply, sold: t.sold };

  async function readEvent(id) {
    const [e, general, vip] = await Promise.all([reader.eventInfo(id), reader.tierInfo(id, TIER.GENERAL), reader.tierInfo(id, TIER.VIP)]);
    return {
      id: String(id),
      name: nameOf(e, id),
      organiser: e.organiser.toLowerCase(),
      startTime: Number(e.startTime),
      endTime: Number(e.endTime),
      maxPerWallet: Number(e.maxPerWallet),
      cancelled: e.cancelled,
      vipListPublished: BigInt(e.vipRoot) !== 0n,
      metadataURI: textOf(() => e.metadataURI) ?? '',
      tiers: { general: tier(general), vip: tier(vip) },
    };
  }

  const newestId = async () => Number(await reader.nextEventId()) - 1;
  /** Call `read` for a group of numbers, from `last` downwards. Whatever fails is read once more. */
  const readGroup = (last, read) => Array.from({ length: Math.min(last, GROUP) }, (_, i) => read(last - i).catch(() => read(last - i)));

  /**
   * Call `read` for every number from `last` down to 1, one group after another. Returns what it `found`, without
   * nulls, and how many reads were `missed`, so that one failure does not hide the rest. Throws if nothing could be read.
   */
  async function readAll(last, read) {
    const found = [];
    const failures = [];
    for (let next = last; next > 0; next -= GROUP) {
      for (const { status, value, reason } of await Promise.allSettled(readGroup(next, read))) {
        if (status === 'rejected') failures.push(reason);
        else if (value) found.push(value);
      }
    }
    if (failures.length > 0 && failures.length === last) throw failures[0];
    return { found, missed: failures.length };
  }

  let doorAddress; // of the backend's relay account; requested once
  async function relayAddress() {
    doorAddress ??= request('GET', '/api/health').then((health) => health.relayAddress);
    try {
      return await doorAddress;
    } catch (error) {
      doorAddress = undefined; // ask again next time
      throw error;
    }
  }

  let index; // the backend's copies of all descriptions; requested once, for the event list
  const descriptions = new Map(); // single ones for the other pages, by event id
  async function indexedMetadata() {
    if (!config.apiUrl) return new Map();
    const { events } = await request('GET', '/api/events', { timeout: 8_000 }).catch(() => ({ events: [] }));
    return new Map(events.filter((e) => e.metadata).map((e) => [e.id, e.metadata]));
  }

  const client = {
    demo: false,

    // ------------------------------------------------------------ wallet
    hasWallet: Boolean(wallet),
    async connect() {
      if (!wallet) throw new AppError('No wallet found. Install MetaMask or another browser wallet.');
      await wallet.request({ method: 'eth_requestAccounts' });
    },
    async walletState() {
      if (!wallet) return { account: null, rightNetwork: true };
      const [accounts, chainId] = await Promise.all([wallet.request({ method: 'eth_accounts' }), wallet.request({ method: 'eth_chainId' })]);
      return { account: accounts[0]?.toLowerCase() ?? null, rightNetwork: Number(chainId) === config.chainId };
    },
    watchWallet(onChange) {
      if (!wallet?.on) return () => {};
      const changed = () => {
        signOut();
        onChange();
      };
      wallet.on('accountsChanged', changed);
      wallet.on('chainChanged', changed);
      return () => {
        wallet.removeListener('accountsChanged', changed);
        wallet.removeListener('chainChanged', changed);
      };
    },
    async switchNetwork() {
      const chainId = toQuantity(config.chainId);
      try {
        await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
      } catch (error) {
        // 4902: the wallet does not know this network yet.
        if ((error.data?.originalError?.code ?? error.code) !== 4902) throw error;
        await wallet.request({
          method: 'wallet_addEthereumChain',
          params: [{ chainId, chainName: networkName, rpcUrls: [config.rpcUrl], blockExplorerUrls: [config.explorerUrl], nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 } }],
        });
      }
    },

    // ------------------------------------------------------------ events
    /** A page of events, newest first. `older` is what to pass for the next page, or null. */
    async listEvents(from) {
      const newest = from ?? (await newestId());
      return { events: await Promise.all(readGroup(newest, readEvent)), older: newest > GROUP ? newest - GROUP : null };
    },
    /** All events of one organiser, newest first, as { found, missed }. */
    myEvents: async (account) => readAll(await newestId(), async (id) => ((await reader.eventInfo(id)).organiser.toLowerCase() === account ? readEvent(id) : null)),
    // An event's venue and description, or null. Separate from the event, because IPFS can take seconds to answer.
    /** For the event list, where one request to the backend covers most events. */
    async listedMetadata({ id, metadataURI }) {
      index ??= indexedMetadata();
      return (await index).get(id) ?? fetchMetadata(metadataURI);
    },
    /** For pages about single events. Many tickets can share one event, so it is asked for once. */
    metadata({ id, metadataURI }) {
      if (!descriptions.has(id)) {
        const copy = config.apiUrl ? request('GET', `/api/events/${id}`, { timeout: 8_000 }).catch(() => null) : Promise.resolve(null);
        descriptions.set(id, copy.then((event) => event?.metadata ?? fetchMetadata(metadataURI)));
      }
      return descriptions.get(id);
    },
    async getEvent(id) {
      try {
        const event = await readEvent(id);
        const offered = TIERS.filter(({ key }) => event.tiers[key]);
        await Promise.all(offered.map(async ({ key, id: tierId }) => { event.tiers[key].quote = await reader.quote(id, tierId); }));
        return event;
      } catch (error) {
        // INVALID_ARGUMENT: the address bar holds something that is not a number.
        if (error.revert?.name === 'UnknownEvent' || error.code === 'INVALID_ARGUMENT') throw new AppError('There is no event with this number.');
        throw error;
      }
    },

    // ------------------------------------------------------------ tickets
    async buy({ event, tier: { key, id: tierId }, shownPrice, onStage }) {
      let proof = [];
      if (key === 'vip') {
        onStage?.('Checking the VIP list');
        ({ proof } = await signedRequest(await signer(), 'GET', `/api/events/${event.id}/vip-proof`));
      }
      const limit = maxPrice(await reader.quote(event.id, tierId), shownPrice);
      const receipt = await send(onStage, 'buyTicket', event.id, tierId, limit, proof, { value: limit });
      const { args } = parsed(receipt, 'TicketPurchased');
      return { tokenId: args.tokenId.toString(), price: args.price };
    },
    /** A wallet's tickets, in the order they arrived, as { found, missed }. */
    async myTickets(account) {
      const count = Number(await reader.balanceOf(account));
      const events = new Map();
      const eventOf = (id) => {
        if (!events.has(id)) events.set(id, readEvent(id).catch((error) => { events.delete(id); throw error; }));
        return events.get(id);
      };
      return readAll(count, async (left) => {
        const id = await reader.tokenOfOwnerByIndex(account, count - left);
        const [ticket, refund] = await Promise.all([reader.ticketInfo(id), reader.refundQuote(id)]);
        const event = await eventOf(ticket.eventId.toString());
        return { tokenId: id.toString(), event, tierId: Number(ticket.tier), used: ticket.used, paid: ticket.paid, refund };
      });
    },
    credits: (account) => reader.credits(account),
    /** Return a ticket from `myTickets` for at least the refund shown. Resolves to the amount credited. */
    async refund({ tokenId, refund }, onStage) {
      const receipt = await send(onStage, 'refundTicket', tokenId, refund);
      return parsed(receipt, 'TicketRefunded').args.amount;
    },
    /** What a wallet gave up by returning tickets early to an event that was cancelled since, or null. */
    async keptShare(eventId, account) {
      const amount = await reader.keptShares(eventId, account);
      const event = amount > 0n ? await reader.eventInfo(eventId) : null;
      return event?.cancelled ? { eventId: String(eventId), eventName: nameOf(event, eventId), amount } : null;
    },
    /** The same for all events, as { found, missed }. */
    keptShares: async (account) => readAll(await newestId(), (id) => client.keptShare(id, account)),
    async claimKeptShare(eventId, onStage) {
      const receipt = await send(onStage, 'claimKeptShare', eventId);
      return parsed(receipt, 'KeptShareReturned').args.amount;
    },
    withdraw: (account, onStage) => send(onStage, 'withdraw', account),

    // ------------------------------------------------------------ door
    /** Ask the server for a one-time challenge and have the holder's wallet sign it. */
    async doorCode(tokenId, account) {
      const { expiresIn, ...message } = await request('POST', '/api/checkin/challenge', { body: { tokenId, holder: account } });
      // Counted on this device's clock, which may be minutes away from the server's.
      const expiresAt = nowSeconds() + expiresIn;
      const signature = await (await signer()).signTypedData(checkInDomain(config.chainId, config.contractAddress), CHECK_IN_TYPES, message);
      return { text: encodeDoorCode({ ...message, signature }), expiresAt };
    },
    /** Check a guest in. Refusing the guest is a result; an error means that the code was not checked to the end. */
    async checkIn(eventId, code) {
      try {
        return await signedRequest(await signer(), 'POST', '/api/checkin/verify', { eventId, code });
      } catch (error) {
        // Without a code, the answer did not come from our server: a venue's Wi-Fi can send its login page instead.
        const refused = error.status < 500 && error.code && ![401, 429].includes(error.status) && !NOT_THE_GUEST.includes(error.code);
        if (!refused) throw error;
        return { status: 'refused', message: error.message };
      }
    },

    // ------------------------------------------------------------ organisers
    isOrganiser: async (account) => reader.hasRole(await reader.ORGANISER_ROLE(), account),
    async createEvent({ details, metadataURI, terms }, onStage) {
      let uri = metadataURI;
      if (!uri) {
        onStage?.('Saving the description to IPFS');
        ({ uri } = await signedRequest(await signer(), 'POST', '/api/metadata', details));
      }
      const receipt = await send(onStage, 'createEvent', { ...terms, name: details.name, metadataURI: uri });
      const eventId = parsed(receipt, 'EventCreated').args.eventId.toString();
      // The index only speeds up browsing, so an event is created even if indexing fails.
      if (config.apiUrl) await signedRequest(await signer(), 'POST', `/api/events/${eventId}/sync`).catch(console.warn);
      return eventId;
    },
    async publishVipList(eventId, addresses, onStage) {
      onStage?.('Building the list');
      const { root, size } = await signedRequest(await signer(), 'PUT', `/api/events/${eventId}/vip-list`, { addresses });
      await send(onStage, 'setVipRoot', eventId, root);
      return size;
    },
    async doorServer(eventId) {
      const address = await relayAddress();
      return { address, authorised: await reader.canCheckIn(eventId, address) };
    },
    setScanner: (eventId, address, allowed, onStage) => send(onStage, 'setScanner', eventId, address, allowed),
    /** Ticket money the contract holds for an event. */
    escrow: async (eventId) => (await reader.ledgerInfo(eventId)).escrow,
    cancelEvent: (eventId, onStage) => send(onStage, 'cancelEvent', eventId),
    releaseProceeds: (eventId, onStage) => send(onStage, 'releaseProceeds', eventId),
  };

  function parsed(receipt, name) {
    for (const entry of receipt.logs) {
      const event = reader.interface.parseLog(entry);
      if (event?.name === name) return event;
    }
    throw new AppError('The transaction went through, but its result could not be read. Reload the page.');
  }

  return client;
}

/** Load ipfs:// metadata through the gateway. Missing or broken metadata is not an error. */
async function fetchMetadata(uri) {
  if (!uri.startsWith('ipfs://')) return null;
  try {
    const response = await fetch(config.ipfsGateway + uri.slice(7), { signal: AbortSignal.timeout(8_000) });
    const data = await response.json();
    const text = (value) => (typeof value === 'string' ? value : '');
    return { description: text(data.description), venue: text(data.venue) };
  } catch {
    return null;
  }
}
