import { AbiCoder, Contract, FetchRequest, JsonRpcProvider, Wallet, concat, getAddress, keccak256, verifyMessage, verifyTypedData } from 'ethers';
import { BLOCKFEST_ABI, TIER } from '../../shared/abi.js';
import { CHECK_IN_TYPES, checkInDomain } from '../../shared/checkin.js';
import { broadcast, wasMined } from './confirmation.js';

/** VIP leaf as computed by BlockFestTickets.vipLeaf. */
export function vipLeaf(chainId, contractAddress, eventId, account) {
  const encoded = AbiCoder.defaultAbiCoder().encode(
    ['uint256', 'address', 'uint256', 'address'],
    [chainId, contractAddress, eventId, account],
  );
  return keccak256(keccak256(encoded));
}

export const hashPair = (left, right) => keccak256(concat([left, right]));

/** Signer of a message, lower-cased, or null if the signature is malformed. */
function recover(verify) {
  try {
    return verify().toLowerCase();
  } catch {
    return null;
  }
}

export const recoverMessageSigner = (message, signature) => recover(() => verifyMessage(message, signature));

export const recoverCheckInSigner = (domain, message, signature) =>
  recover(() => verifyTypedData(domain, CHECK_IN_TYPES, message, signature));

/** Everything the services need from Ethereum. Addresses are lower-case, times are numbers, ids are strings. */
export async function createChain({ rpcUrl, chainId, contractAddress, scannerPrivateKey, log, rpcTimeoutMs = 10_000 }) {
  // ethers waits 5 minutes by default, and a check-in that hangs holds up all the ones queued behind it.
  const rpc = new FetchRequest(rpcUrl);
  rpc.timeout = rpcTimeoutMs;
  const provider = new JsonRpcProvider(rpc, chainId, { staticNetwork: true });
  const relay = new Wallet(scannerPrivateKey, provider);
  const contract = new Contract(contractAddress, BLOCKFEST_ABI, relay);
  const domain = checkInDomain(chainId, contractAddress);

  if ((await provider.getCode(contractAddress)) === '0x') {
    throw new Error(`No contract at ${contractAddress} on chain ${chainId}`);
  }
  const organiserRole = await contract.ORGANISER_ROLE();

  /** Resolve to null when the contract reverts with the given error; let RPC failures through. */
  const nullOn = async (errorName, call) => {
    try {
      return await call();
    } catch (error) {
      if (error.revert?.name === errorName) return null;
      throw error;
    }
  };

  // One relay account means one nonce sequence, so transactions are submitted one at a time.
  let submissions = Promise.resolve();
  const submit = (send) => {
    const sent = submissions.then(send);
    submissions = sent.catch(() => {});
    return sent;
  };

  return {
    relayAddress: relay.address,
    checksumAddress: getAddress,
    recoverMessageSigner,
    recoverCheckInSigner: (message, signature) => recoverCheckInSigner(domain, message, signature),
    vipLeaf: (eventId, account) => vipLeaf(chainId, contractAddress, eventId, account),
    hashPair,

    readEvent: (eventId) =>
      nullOn('UnknownEvent', async () => {
        const e = await contract.eventInfo(eventId);
        return {
          organiser: e.organiser.toLowerCase(),
          startTime: Number(e.startTime),
          endTime: Number(e.endTime),
          cancelled: e.cancelled,
          vipRoot: e.vipRoot,
          name: e.name,
          metadataURI: e.metadataURI,
        };
      }),

    readTicket: (tokenId) =>
      nullOn('ERC721NonexistentToken', async () => {
        const [owner, ticket] = await Promise.all([contract.ownerOf(tokenId), contract.ticketInfo(tokenId)]);
        return {
          owner: owner.toLowerCase(),
          eventId: ticket.eventId.toString(),
          tier: Number(ticket.tier) === TIER.VIP ? 'vip' : 'general',
          used: ticket.used,
        };
      }),

    canCheckIn: async (eventId, account) =>
      (await nullOn('UnknownEvent', () => contract.canCheckIn(eventId, account))) ?? false,
    isOrganiser: (account) => contract.hasRole(organiserRole, account),

    /** Submit a check-in. `confirmed` is false if it is not known to be mined; refusals and reverts throw. */
    async checkIn(tokenId, holder) {
      const hash = await submit(async () => {
        // Signing here, not in ethers, gives the hash before anything is sent. Errors up to that point are final.
        const call = await contract.checkIn.populateTransaction(tokenId, holder);
        const signed = await relay.signTransaction(await relay.populateTransaction(call));
        await broadcast(() => provider.send('eth_sendRawTransaction', [signed]), log);
        return keccak256(signed);
      });
      return { hash, confirmed: await wasMined(() => provider.getTransactionReceipt(hash)) };
    },
  };
}
