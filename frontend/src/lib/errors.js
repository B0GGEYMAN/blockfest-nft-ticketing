import { formatEth, formatPayout } from './format.js';

/** An error whose message is already written for the person using the app. */
export class AppError extends Error {}

const REVERTS = {
  SoldOut: () => 'That was the last seat, and someone else just took it.',
  SaleClosed: () => 'Ticket sales for this event have closed.',
  EventIsCancelled: () => 'This event was cancelled.',
  WalletLimitReached: ([, limit]) => `This wallet has already bought the maximum of ${limit} tickets for this event.`,
  NotOnVipList: () => 'This wallet is not on the published VIP list.',
  PriceAboveMax: ([price]) => `The price rose to ${formatEth(price)} before your purchase went through. Check the new price and buy again.`,
  RefundWindowClosed: () => 'Refunds close 2 days before the event starts.',
  RefundBelowMin: ([amount]) => `The refund dropped to ${formatPayout(amount)} while this page was open. The ticket was not returned.`,
  TicketAlreadyUsed: () => 'This ticket has been used, so it cannot be refunded.',
  NotTicketHolder: () => 'This wallet no longer holds that ticket.',
  ProceedsLocked: () => 'Proceeds unlock 3 days after the event ends.',
  NothingToWithdraw: () => 'There is nothing to withdraw.',
  EventSettled: () => 'This event has settled and can no longer be cancelled.',
  EtherTransferFailed: () => 'Your wallet contract refused the payment.',
  InvalidEvent: () => 'The contract rejected these event details. Check the dates, seat numbers and wallet limit.',
  InvalidTier: () => 'The starting price must lie between the lowest and highest price.',
  EnforcedPause: () => 'Sales are paused by the administrator. Refunds and withdrawals still work.',
  AccessControlUnauthorizedAccount: () => 'This wallet does not have the organiser role.',
};

/** Turn wallet, contract and network errors into something a person can act on. */
export function explain(error) {
  if (error instanceof AppError) return error.message;
  const revert = error?.revert;
  if (revert && REVERTS[revert.name]) return REVERTS[revert.name](revert.args);
  if (error?.code === 'INSUFFICIENT_FUNDS' || /insufficient funds/i.test(error?.info?.error?.message)) {
    return 'This wallet does not have enough ETH for the ticket and the network fee.';
  }
  switch (error?.code) {
    case 'ACTION_REJECTED':
    case 4001:
      return 'You declined the request in your wallet. Nothing was sent.';
    case -32002:
      return 'Your wallet already has a request open. Finish it there first.';
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
      return 'The network did not answer. Check your connection and try again.';
    default:
      console.error(error);
      return 'The contract or network refused the request. Reload the page and try again.';
  }
}
