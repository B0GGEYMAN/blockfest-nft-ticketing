import { useId, useState } from 'react';
import { ticketPrice } from '../../../shared/pricing.js';
import { formatEth } from '../lib/format.js';

/** Try out the contract's pricing rule: price for any number of sold seats and days to go. */
export default function PriceLab({ tier, initialSold, initialDays, caption }) {
  const id = useId();
  const supply = Number(tier.supply);
  const [sold, setSold] = useState(initialSold);
  const [days, setDays] = useState(initialDays);
  const price = ticketPrice({ ...tier, sold: BigInt(sold), timeLeft: BigInt(days) * 86_400n });

  return (
    <div className="price-lab">
      <output className="lab-price" htmlFor={`${id}-sold ${id}-days`}>{formatEth(price)}</output>
      <label htmlFor={`${id}-sold`}>
        <span>Seats sold</span> <strong>{sold} of {supply}</strong>
      </label>
      <input id={`${id}-sold`} type="range" min="0" max={supply - 1} value={sold} onChange={(event) => setSold(Number(event.target.value))} />
      <label htmlFor={`${id}-days`}>
        <span>Days to go</span> <strong>{days}</strong>
      </label>
      <input id={`${id}-days`} type="range" min="0" max="60" value={days} onChange={(event) => setDays(Number(event.target.value))} />
      <p className="hint">{caption}</p>
    </div>
  );
}
