import { TIER } from '../../../shared/abi.js';
import { ticketPrice } from '../../../shared/pricing.js';
import { nowSeconds } from './format.js';

export const TIERS = [
  { key: 'general', id: TIER.GENERAL, label: 'General' },
  { key: 'vip', id: TIER.VIP, label: 'VIP' },
];

export const tierById = (id) => TIERS.find((tier) => tier.id === id);

/** Price of a tier's next ticket right now, computed the same way as the contract. */
export function currentPrice(event, tier) {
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
