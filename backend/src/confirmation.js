import { setTimeout as sleep } from 'node:timers/promises';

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
