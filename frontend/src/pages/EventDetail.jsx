import { useCallback, useState } from 'react';
import { REFUND_CUTOFF, SETTLEMENT_DELAY } from '../../../shared/pricing.js';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from '../components/ActionButton.jsx';
import BlockArt from '../components/BlockArt.jsx';
import KeptShares from '../components/KeptShares.jsx';
import PriceLab from '../components/PriceLab.jsx';
import { LoadError, Notice, TicketSkeleton } from '../components/Status.jsx';
import { formatDateTime, formatDay, formatEth, formatPayout, shortAddress, timeUntil } from '../lib/format.js';
import { useAction, useLoad, useMetadata, useNow } from '../lib/hooks.js';
import { TIERS, currentPrice, refundsClosed, saleBlock } from '../lib/tickets.js';

const DAY = 86_400;

function Offer({ event, tierInfo, reload }) {
  const { client, account, rightNetwork, connect } = useWallet();
  const { stage, error, run } = useAction();
  const [bought, setBought] = useState(null);
  const tier = event.tiers[tierInfo.key];
  const block = saleBlock(event, tier) ?? (tierInfo.key === 'vip' && !event.vipListPublished ? 'VIP list not published yet' : null);
  const left = tier.supply - tier.sold;
  const price = currentPrice(event, tier);

  const buy = async () => {
    const ticket = await run((onStage) => client.buy({ event, tier: tierInfo, account, shownPrice: price, onStage }));
    if (ticket) setBought(ticket);
    reload(); // also after a failure, which may mean that the price or the seats have changed
  };

  return (
    <section className={`offer ${tierInfo.key}${bought ? ' torn' : ''}`} aria-labelledby={`offer-${tierInfo.key}`}>
      <div className="offer-main">
        <h2 id={`offer-${tierInfo.key}`}>{tierInfo.label}</h2>
        <p className="offer-price">{formatEth(price)}</p>
        <p>{left.toString()} of {tier.supply.toString()} seats left. The price stays between {formatEth(tier.floor)} and {formatEth(tier.cap)}.</p>
        {tierInfo.key === 'vip' && <p>Only wallets on the organiser's VIP list can buy this ticket.</p>}
      </div>
      <div className="offer-stub">
        {bought ? (
          <div role="status">
            <strong>Ticket {bought.tokenId} is yours</strong>
            <span>You paid {formatEth(bought.price)}.</span>
            <a className="button" href="#/tickets">See my tickets</a>
          </div>
        ) : block ? (
          <strong>{block}</strong>
        ) : !account ? (
          <button className="button" onClick={connect}>Connect wallet to buy</button>
        ) : (
          <ActionButton stage={stage} disabled={!rightNetwork} onClick={buy}>Buy {tierInfo.label} ticket</ActionButton>
        )}
        {!bought && !block && refundsClosed(event) && <span>No refund any more, unless the event is cancelled.</span>}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );
}

function RefundTimeline({ event }) {
  const now = useNow(60);
  const cutoff = event.startTime - Number(REFUND_CUTOFF);
  const steps = [
    { share: '90% back', until: event.startTime - 14 * DAY },
    { share: '60% back', until: event.startTime - 7 * DAY },
    { share: '30% back', until: cutoff },
    { share: 'No refund', until: Infinity },
  ];
  const current = steps.findIndex((step) => now <= step.until);
  return (
    <ol className="refund-timeline">
      {steps.map((step, i) => (
        <li key={step.share} className={i < current ? 'past' : undefined} aria-current={i === current ? 'step' : undefined}>
          <strong>{step.share}</strong>
          <span>{step.until === Infinity ? `after ${formatDateTime(cutoff)}` : `until ${formatDay(step.until)}`}</span>
        </li>
      ))}
    </ol>
  );
}

export default function EventDetail({ param }) {
  const { client } = useWallet();
  const load = useCallback(() => client.getEvent(param), [client, param]);
  const { data: event, error, loading, reload } = useLoad(load);
  const metadata = useMetadata(client.metadata, event);
  const [claimed, setClaimed] = useState(null);
  useNow(15); // keeps the countdown and the sale status current

  if (error && !event) return <section className="page"><LoadError error={error} onRetry={reload}><a className="button quiet" href="#/events">See all events</a></LoadError></section>;
  if (loading && !event) return <section className="page"><TicketSkeleton count={2} label="Loading event" /></section>;

  const { general, vip } = event.tiers;
  const sample = general ?? vip;
  const daysLeft = Math.min(60, Math.max(0, Math.floor((event.startTime - Date.now() / 1000) / DAY)));

  return (
    <>
      <div className="event-banner"><BlockArt seed={event.id} columns={24} rows={4} muted={event.cancelled} /></div>
      <article className="page event-page">
        <header>
          <h1>{event.name}</h1>
          <p className="lead">
            {formatDateTime(event.startTime)}, {timeUntil(event.startTime)}
            {metadata?.venue && <><br />{metadata.venue}</>}
          </p>
          {metadata?.description && <p>{metadata.description}</p>}
          <p className="hint">Organised by <span title={event.organiser}>{shortAddress(event.organiser)}</span>. Up to {event.maxPerWallet} tickets per wallet.</p>
        </header>
        {error && (
          <Notice kind="error">Seats and prices below may be out of date. {error} <button className="link" onClick={reload}>Try again</button></Notice>
        )}
        {event.cancelled && (
          <>
            <Notice kind="warning">This event was cancelled. If you hold a ticket, <a href="#/tickets">collect its original price</a>.</Notice>
            {claimed && <Notice kind="success">{formatPayout(claimed)} claimed. <a href="#/tickets">Withdraw it on the My tickets page</a>.</Notice>}
            <KeptShares eventId={event.id} onClaimed={setClaimed} />
          </>
        )}
        {TIERS.filter(({ key }) => event.tiers[key]).map((tierInfo) => (
          <Offer key={tierInfo.key} event={event} tierInfo={tierInfo} reload={reload} />
        ))}
        <div className="columns">
          <section>
            <h2>If you change your mind</h2>
            <p>A refund is a share of the ticket's original price: what its first buyer paid here, not the current price and not the price of a resale. Whoever holds the ticket gets the refund.</p>
            <RefundTimeline event={event} />
            <p>If the event is cancelled, whoever holds a ticket gets 100% of its original price. Anybody who returned a ticket earlier can then claim the rest of that price. Otherwise the organiser is paid no sooner than {Number(SETTLEMENT_DELAY) / DAY} days after the event ends.</p>
          </section>
          {sample.supply > 1n && !event.cancelled && (
            <section>
              <h2>What it could cost later</h2>
              <PriceLab tier={sample} initialSold={Math.min(Number(sample.sold), Number(sample.supply) - 1)} initialDays={daysLeft} caption={`${general ? 'General' : 'VIP'} tickets for this event, starting from today's numbers.`} />
            </section>
          )}
        </div>
      </article>
    </>
  );
}
