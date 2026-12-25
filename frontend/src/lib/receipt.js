import { AppError } from './errors.js';

/**
 * Wait until a transaction is mined and return its receipt. Speeding one up in the wallet replaces it
 * with an identical one, which ethers reports as an error although the action went through.
 */
export async function minedReceipt(transaction) {
  try {
    return await transaction.wait();
  } catch (error) {
    if (error.code === 'CALL_EXCEPTION') throw error;
    if (error.code !== 'TRANSACTION_REPLACED') {
      throw new AppError('Your transaction was sent, but the network stopped answering before it was confirmed. Check it in your wallet before you try again.');
    }
    if (error.cancelled) throw new AppError('Your wallet replaced this transaction with another one, so it did not go through.');
    if (error.receipt.status === 0) throw error;
    return error.receipt;
  }
}
