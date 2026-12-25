import { TIER } from '../../../shared/abi.js';
import { ticketPrice } from '../../../shared/pricing.js';
import { AppError } from './errors.js';
import { formatEth, formatPayout, nowSeconds } from './format.js';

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

// Room for the price to move before the purchase is mined. The contract returns what is not used.
const withSlippage = (price) => (price * 103n) / 100n;

/** The most to send for a ticket: never above the price on the page plus 3%. Throws if a fresh quote is. */
export function maxPrice(quoted, shown) {
  if (quoted > withSlippage(shown)) {
    throw new AppError(`The price rose to ${formatEth(quoted)} while this page was open. Check the new price and buy again.`);
  }
  return withSlippage(quoted < shown ? quoted : shown);
}

/**
 * Returning a ticket has no minimum on chain, so check that the refund has not dropped since the page loaded.
 * Zero means that the ticket cannot be returned at all, and the contract's own error says why.
 */
export function checkRefund(current, shown) {
  if (current > 0n && current < shown) {
    throw new AppError(`The refund dropped to ${formatPayout(current)} while this page was open. The ticket was not returned.`);
  }
}
