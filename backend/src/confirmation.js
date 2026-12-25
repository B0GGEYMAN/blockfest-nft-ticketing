const CONFIRMATION_WAIT_MS = 45_000;

/**
 * Wait for a submitted transaction. True once it is mined, false if its fate is still unknown; throws
 * only if it reverted. Losing the RPC node while waiting does not take the transaction back.
 */
export async function wasMined(transaction) {
  try {
    await transaction.wait(1, CONFIRMATION_WAIT_MS);
    return true;
  } catch (error) {
    if (error.code === 'CALL_EXCEPTION') throw error;
    return false;
  }
}
