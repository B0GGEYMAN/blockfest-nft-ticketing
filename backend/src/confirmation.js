import { setTimeout as sleep } from 'node:timers/promises';

// The node's own reasons for turning a transaction down. Anything else, such as a lost reply, leaves it open.
const REFUSALS = ['INSUFFICIENT_FUNDS', 'NONCE_EXPIRED', 'REPLACEMENT_UNDERPRICED'];

/** Hand a signed transaction to the node. Throws only if the node refused it, because it may be out there otherwise. */
export async function broadcast(send, log) {
  try {
    await send();
  } catch (error) {
    if (REFUSALS.includes(error.code)) throw error;
    log.error('unclear whether a check-in was sent', { error: error.shortMessage ?? error.message });
  }
}

/**
 * Wait for a transaction that is already with the network. True once it is mined, false if its fate is
 * still unknown at the deadline; throws only if it reverted. A failed request says nothing about the
 * transaction, so it is made again. ethers' own wait() leaves such a failure unhandled, which ends the process.
 */
export async function wasMined(getReceipt, { waitMs = 45_000, pollMs = 2_000 } = {}) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const receipt = await getReceipt().catch(() => null);
    if (receipt?.status === 0) throw new Error('The transaction reverted');
    if (receipt) return true;
    await sleep(pollMs);
  }
  return false;
}
