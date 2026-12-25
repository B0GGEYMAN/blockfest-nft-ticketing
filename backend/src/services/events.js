import { buildVipTree } from '../../../shared/merkle.js';
import { HttpError } from '../errors.js';
import * as valid from '../validation.js';

const MAX_CACHED_TREES = 20;

/** Event index, metadata pinning and VIP lists. The chain stays the source of truth for terms and money. */
export function createEventService({ store, chain, ipfs, now }) {
  async function ownEvent(rawId, session) {
    const id = valid.id(rawId, 'event id');
    const event = await chain.readEvent(id);
    if (!event) throw new HttpError(404, 'event_not_found', 'There is no such event on chain.');
    if (event.organiser !== session.address) {
      throw new HttpError(403, 'not_organiser', 'Only the organiser of this event can do that.');
    }
    return { id, event };
  }

  const vipTree = (eventId, addresses) =>
    buildVipTree(addresses, { hashLeaf: (address) => chain.vipLeaf(eventId, address), hashPair: chain.hashPair });

  // A proof needs the whole tree, and hashing 5,000 wallets blocks the server, so recent trees are kept.
  const trees = new Map();
  function cachedTree(eventId, { root, addresses }) {
    if (!trees.has(root)) {
      if (trees.size === MAX_CACHED_TREES) trees.delete(trees.keys().next().value);
      trees.set(root, vipTree(eventId, addresses));
    }
    return trees.get(root);
  }

  /** The latest upload, followed by the earlier ones that were kept. */
  const uploads = (stored) => (stored ? [stored, ...(stored.earlier ?? [])] : []);

  return {
    async list() {
      return { events: await store.listEvents() };
    },

    async get(rawId) {
      const event = await store.getEvent(valid.id(rawId, 'event id'));
      if (!event) throw new HttpError(404, 'event_not_indexed', 'This event is not in the index.');
      return event;
    },

    /** Copy an event from the chain, and its metadata from IPFS, into the index. */
    async sync(rawId, session) {
      const { id, event } = await ownEvent(rawId, session);
      const record = {
        id,
        name: event.name,
        organiser: event.organiser,
        startTime: event.startTime,
        endTime: event.endTime,
        cancelled: event.cancelled,
        metadataURI: event.metadataURI,
        metadata: await ipfs.fetchMetadata(event.metadataURI),
        indexedAt: now(),
      };
      await store.putEvent(record);
      return record;
    },

    async pinMetadata(body, session) {
      const document = valid.metadata(body);
      if (!(await chain.isOrganiser(session.address))) {
        throw new HttpError(403, 'not_organiser', 'Your wallet does not have the organiser role.');
      }
      return { uri: await ipfs.pinJson(document) };
    },

    /** Store the list and return the root the organiser must publish with setVipRoot. */
    async putVipList(rawId, body, session) {
      const addresses = valid.addressList(body?.addresses);
      const { id, event } = await ownEvent(rawId, session);
      const { root, size } = vipTree(id, addresses);
      // Until the new root is on chain, buyers need the list that is there now, or the last upload if its
      // transaction is still on its way.
      const earlier = uploads(await store.getVipList(id))
        .filter((list) => list.root !== root)
        .filter((list, i) => i === 0 || list.root === event.vipRoot)
        .map((list) => ({ root: list.root, addresses: list.addresses }));
      await store.putVipList(id, { root, addresses, earlier });
      return { root, size };
    },

    /** A signed-in wallet's own proof. It contains a neighbour's hash, which others can compare with a wallet they suspect. */
    async vipProof(rawId, session) {
      const id = valid.id(rawId, 'event id');
      const [stored, event] = await Promise.all([store.getVipList(id), chain.readEvent(id)]);
      if (!event) throw new HttpError(404, 'event_not_found', 'There is no such event on chain.');
      const published = uploads(stored).find((list) => list.root === event.vipRoot);
      const list = published ?? stored;
      const proof = list && cachedTree(id, list).proofFor(session.address);
      if (!proof) throw new HttpError(403, 'not_on_list', 'This wallet is not on the VIP list for this event.');
      if (!published) {
        throw new HttpError(409, 'list_not_published', 'The organiser has not published this version of the VIP list on chain yet.');
      }
      return { proof };
    },
  };
}
