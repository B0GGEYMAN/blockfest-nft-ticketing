const WEI = 10n ** 18n;

const STEP = 10n ** 13n;

/** `units` are hundred-thousandths of an ETH. */
function show(units) {
  const fraction = (units % 100_000n).toString().padStart(5, '0').replace(/0+$/, '');
  return `${units / 100_000n}${fraction && `.${fraction}`} ETH`;
}

/** A price: five decimals, rounded up so it is never understated. */
export const formatEth = (wei) => show((wei + STEP - 1n) / STEP);

/** Money coming to the user: five decimals, rounded down so it is never overstated. */
export const formatPayout = (wei) => show(wei / STEP);

/** Parse a decimal ETH amount to wei, or return null if it is not one. */
export function parseEth(text) {
  const match = /^(\d{1,9})(?:\.(\d{1,18}))?$/.exec(text.trim());
  return match && BigInt(match[1]) * WEI + BigInt((match[2] ?? '').padEnd(18, '0'));
}

export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const nowSeconds = () => Math.floor(Date.now() / 1000);

const dateTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
// Start times come from the chain as any uint64, but JavaScript dates end in the year 275760.
const LAST_DATE = 8.64e12;
const format = (formatter, seconds) => (seconds > LAST_DATE ? 'far in the future' : formatter.format(seconds * 1000));
export const formatDateTime = (seconds) => format(dateTime, seconds);
export const formatDay = (seconds) => format(day, seconds);

export function timeUntil(seconds) {
  const left = seconds - nowSeconds();
  if (left <= 0) return 'started';
  if (left < 3_600) return `in ${Math.ceil(left / 60)} min`;
  if (left < 172_800) return `in ${Math.floor(left / 3_600)} hours`;
  return `in ${Math.floor(left / 86_400)} days`;
}
