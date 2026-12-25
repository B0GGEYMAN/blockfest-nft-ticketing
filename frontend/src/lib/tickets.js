import { TIER } from '../../../shared/abi.js';
import { SETTLEMENT_DELAY, refundBps, ticketPrice } from '../../../shared/pricing.js';
import { AppError } from './errors.js';
import { formatEth, nowSeconds } from './format.js';

export const TIERS = [
  { key: 'general', id: TIER.GENERAL, label: 'General' },
  { key: 'vip', id: TIER.VIP, label: 'VIP' },
];

export const tierById = (id) => TIERS.find((tier) => tier.id === id);

/**
 * Price of a tier's next ticket: the contract's own quote where the page loaded one, or else computed the
 * same way. A device clock that is days slow would compute a price that is too low to buy at.
 */
export function currentPrice(event, tier) {
  if (tier.quote !== undefined) return tier.quote;
  const timeLeft = BigInt(Math.max(0, event.startTime - nowSeconds()));
  return ticketPrice({ ...tier, timeLeft });
}

/** Why a tier cannot be bought, or null if it can. */
export function saleBlock(event, tier) {
  if (event.cancelled) return 'Cancelled';
  if (event.startTime <= nowSeconds()) return 'Sales closed';
  if (tier.sold >= tier.supply) return 'Sold out';
  return null;
}

/** Whether a ticket bought now can no longer be returned. A cancellation still pays back its original price. */
export const refundsClosed = (event) => refundBps(BigInt(event.startTime), BigInt(nowSeconds())) === 0n;

/** When an event's proceeds unlock and it can no longer be cancelled. */
export const settlesAt = (event) => event.endTime + Number(SETTLEMENT_DELAY);

/** How much of the money held for an event its organiser can collect now. A cancelled event pays them nothing. */
export const collectable = (event, escrow) => (!event.cancelled && nowSeconds() >= settlesAt(event) ? escrow : 0n);

// Room for the price to move before the purchase is mined. The contract returns what is not used.
const withSlippage = (price) => (price * 103n) / 100n;

/** The most to send for a ticket: never above the price on the page plus 3%. Throws if a fresh quote is. */
export function maxPrice(quoted, shown) {
  if (quoted > withSlippage(shown)) {
    throw new AppError(`The price rose to ${formatEth(quoted)} while this page was open. Check the new price and buy again.`);
  }
  return withSlippage(quoted < shown ? quoted : shown);
}
