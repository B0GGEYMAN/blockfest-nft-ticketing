import { decodeDoorCode } from '../../../shared/checkin.js';
import { CHECK_IN_LEAD } from '../../../shared/pricing.js';
import { HttpError } from '../errors.js';
import * as valid from '../validation.js';

// Longer than any realistic wait for a submitted transaction to be mined.
const LOCK_TTL = 10 * 60;
// Anybody can sign in, and each try of a wallet that is no scanner costs a contract read.
const MAX_REFUSALS_PER_MINUTE = 10;

/**
 * Door check-in. The holder's wallet signs a single-use, short-lived nonce, so a screenshot is
 * worthless once the code has been scanned or has expired.
 */
export function createCheckInService({ store, chain, randomHex, now, doorCodeTtl, log }) {
  /** Read the ticket and its event from the chain and require that it can be checked in right now. */
  async function admissibleTicket(tokenId, holder) {
    const ticket = await chain.readTicket(tokenId);
    if (!ticket) throw new HttpError(404, 'ticket_not_found', 'This ticket does not exist or was refunded.');
    if (ticket.owner !== holder) throw new HttpError(403, 'not_holder', 'This wallet no longer holds the ticket.');
    if (ticket.used) throw new HttpError(409, 'already_used', 'This ticket has already been used.');

    const event = await chain.readEvent(ticket.eventId);
    if (event.cancelled) throw new HttpError(409, 'event_cancelled', 'This event was cancelled.');
    if (now() < event.startTime - Number(CHECK_IN_LEAD)) {
      throw new HttpError(409, 'doors_closed', 'Door codes open 12 hours before the event starts.');
    }
    if (now() > event.endTime) throw new HttpError(409, 'event_over', 'This event has ended.');
    return { ...ticket, eventName: event.name };
  }

  let refusals = { minute: 0, counts: new Map() };

  /** Require that a wallet may scan for an event. Stops wallets that keep trying before the contract is read. */
  async function requireScanner(eventId, wallet) {
    const minute = Math.floor(now() / 60);
    if (refusals.minute !== minute) refusals = { minute, counts: new Map() };
    const { counts } = refusals;
    const count = (change) => counts.set(wallet, (counts.get(wallet) ?? 0) + change);

    if (counts.get(wallet) >= MAX_REFUSALS_PER_MINUTE) {
      throw new HttpError(429, 'rate_limited', 'Your wallet is not a scanner for this event. Wait a minute before you try again.');
    }
    count(1); // before the answer, so that a burst cannot slip through
    let allowed = true; // a failed read is not the wallet's fault
    try {
      allowed = await chain.canCheckIn(eventId, wallet);
    } finally {
      if (allowed) count(-1);
    }
    if (!allowed) throw new HttpError(403, 'not_scanner', 'Your wallet is not a scanner for this event.');
  }

  /** Never fails: the outcome on chain is what counts, and a lock left behind expires by itself. */
  const unlock = (tokenId) =>
    store.take('lock', tokenId).catch((error) => log.error('lock not removed', { tokenId, error: error.message }));

  return {
    async challenge(body) {
      const tokenId = valid.id(body?.tokenId, 'tokenId');
      const holder = valid.address(body?.holder, 'holder');
      const { eventId } = await admissibleTicket(tokenId, holder);
      const nonce = `0x${randomHex(32)}`;
      const expiresAt = now() + doorCodeTtl;
      await store.createOnce('challenge', nonce, { eventId, tokenId, holder }, expiresAt);
      // expiresAt is signed. expiresIn is for display, because the guest's clock may differ from the server's.
      return { eventId, tokenId, holder, nonce, expiresAt, expiresIn: doorCodeTtl };
    },

    async verify(body, session) {
      const code = decodeDoorCode(body?.code);
      if (!code) throw new HttpError(400, 'unreadable_code', 'This is not a BlockFest door code.');
      // The door names its event. The code must not choose it: any organiser can create an event with the
      // same name and make this wallet and the relay its scanners, without asking either.
      const eventId = valid.id(body.eventId, 'eventId');
      if (code.eventId !== eventId) {
        throw new HttpError(422, 'wrong_event', `This code is for event ${code.eventId}. This door is for event ${eventId}.`);
      }
      const { tokenId, nonce, expiresAt, signature } = code;
      const holder = code.holder.toLowerCase();

      await requireScanner(eventId, session.address);
      if (expiresAt <= now()) throw new HttpError(410, 'code_expired', 'This code has expired. Ask the guest to refresh it.');
      if (chain.recoverCheckInSigner({ eventId, tokenId, holder, nonce, expiresAt }, signature) !== holder) {
        throw new HttpError(422, 'bad_signature', 'The code was not signed by the ticket holder.');
      }
      const ticket = await admissibleTicket(tokenId, holder);

      if (!(await chain.canCheckIn(eventId, chain.relayAddress))) {
        throw new HttpError(409, 'relay_not_authorised', 'The door server is not authorised for this event yet. The organiser can authorise it on the Organise page.');
      }

      // Reads are done, so an RPC failure above does not cost the guest their code. From here it is spent.
      const issued = await store.take('challenge', nonce.toLowerCase());
      if (!issued) throw new HttpError(409, 'code_spent', 'This code was already scanned. Ask the guest to refresh it.');
      if (issued.tokenId !== tokenId || issued.holder !== holder || issued.eventId !== eventId || ticket.eventId !== eventId) {
        throw new HttpError(422, 'code_mismatch', 'This code does not match the ticket it was issued for.');
      }
      if (!(await store.createOnce('lock', tokenId, {}, now() + LOCK_TTL))) {
        throw new HttpError(409, 'in_progress', 'This ticket is already being checked in.');
      }

      let result;
      try {
        result = await chain.checkIn(tokenId, holder);
      } catch (error) {
        await unlock(tokenId);
        log.error('check-in transaction failed', { tokenId, error: error.shortMessage ?? error.message });
        throw new HttpError(502, 'chain_rejected', 'The check-in did not go through on chain. Ask for a fresh code and try again.');
      }
      // An unconfirmed transaction keeps the lock, so the ticket cannot be admitted twice meanwhile.
      // The guest does not wait for the store either: the chain has the last word on a confirmed one.
      if (result.confirmed) unlock(tokenId);

      return {
        status: result.confirmed ? 'admitted' : 'pending',
        transactionHash: result.hash,
        eventId,
        eventName: ticket.eventName,
        tokenId,
        holder,
        tier: ticket.tier,
      };
    },
  };
}
