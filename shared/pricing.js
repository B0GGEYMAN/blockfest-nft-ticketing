// BigInt mirror of contracts/src/PricingLib.sol and the refund schedule in BlockFestTickets.sol.
// The contract always decides; this copy powers previews. Both are tested against
// contracts/test/vectors/pricing-vectors.json.

const DAY = 86_400n;

export const WAD = 10n ** 18n;
export const DEMAND_SWING = 3n * 10n ** 17n;
export const URGENCY_MAX = 2n * 10n ** 17n;
export const URGENCY_WINDOW = 30n * DAY;

export const REFUND_CUTOFF = 2n * DAY;
export const CHECK_IN_LEAD = DAY / 2n;
export const SETTLEMENT_DELAY = 3n * DAY;

/** Next ticket's price in wei. Every argument is a BigInt; `timeLeft` is in seconds. */
export function ticketPrice({ base, floor, cap, sold, supply, timeLeft }) {
  if (supply <= 0n || sold < 0n || sold > supply || timeLeft < 0n) {
    throw new RangeError('sold must be within a non-zero supply and timeLeft must not be negative');
  }
  let multiplier = WAD - DEMAND_SWING + (2n * DEMAND_SWING * sold) / supply;
  if (timeLeft < URGENCY_WINDOW) {
    multiplier += (URGENCY_MAX * (URGENCY_WINDOW - timeLeft)) / URGENCY_WINDOW;
  }
  let price = (base * multiplier) / WAD;
  if (price < floor) price = floor;
  if (price > cap) price = cap;
  return price;
}

/** Refundable share in basis points at time `at` for an event starting at `startTime` (unix seconds). */
export function refundBps(startTime, at) {
  if (at + REFUND_CUTOFF > startTime) return 0n;
  const timeLeft = startTime - at;
  if (timeLeft >= 14n * DAY) return 9_000n;
  if (timeLeft >= 7n * DAY) return 6_000n;
  return 3_000n;
}
