import { useState } from 'react';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from '../components/ActionButton.jsx';
import BlockArt from '../components/BlockArt.jsx';
import PriceLab from '../components/PriceLab.jsx';
import { EmptyState, LoadError, Notice, TicketSkeleton } from '../components/Status.jsx';
import { formatDateTime, formatEth, parseEth, timeUntil } from '../lib/format.js';
import { useAction, useLoad, useMetadata, useNow } from '../lib/hooks.js';
import { TIERS, currentPrice, saleBlock } from '../lib/tickets.js';

const EXAMPLE = { base: parseEth('0.02'), floor: 0n, cap: parseEth('1'), supply: 200n };

function EventTicket({ event }) {
  const { client } = useWallet();
  const metadata = useMetadata(client.listedMetadata, event);
  const offers = TIERS.flatMap(({ key, label }) => {
    const tier = event.tiers[key];
    return tier ? [{ key, label, block: saleBlock(event, tier), price: currentPrice(event, tier), left: tier.supply - tier.sold }] : [];
  });
  return (
    <li className={`ticket${event.cancelled ? ' void' : ''}`}>
      <BlockArt seed={event.id} muted={event.cancelled} />
      <div className="ticket-body">
        <h3><a href={`#/event/${event.id}`}>{event.name}</a></h3>
        <p>{formatDateTime(event.startTime)}</p>
        {metadata?.venue && <p>{metadata.venue}</p>}
        <p className="when">{event.cancelled ? 'Cancelled. Ticket holders can collect the original price.' : `Starts ${timeUntil(event.startTime)}`}</p>
      </div>
      <dl className="stub">
        {offers.map(({ key, label, block, price, left }) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              <strong>{block ?? formatEth(price)}</strong>
              {!block && <span>{left.toString()} left</span>}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

export default function Events() {
  const { client } = useWallet();
  const { data: newest, error, loading, reload } = useLoad(client.listEvents);
  const [more, setMore] = useState([]); // pages of older events, on request
  const { stage, error: moreError, run } = useAction();
  const now = useNow(30);

  const pages = newest && [newest, ...more];
  const older = pages?.at(-1).older;
  const showOlder = async () => {
    const page = await run(() => client.listEvents(older), 'Loading');
    if (page) setMore([...more, page]);
  };
  const upcoming = pages?.flatMap((page) => page.events).filter((event) => event.endTime > now).sort((a, b) => a.cancelled - b.cancelled || a.startTime - b.startTime);

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h1>Early seats cost less</h1>
          <p>
            A ticket's price depends on two things: how many seats have sold and how soon the event starts.
            Your payment stays in the contract until the event is over, and you can return a ticket for part of
            the price up to 2 days before.
          </p>
        </div>
        <PriceLab tier={EXAMPLE} initialSold={60} initialDays={35} caption="An example ticket with a base price of 0.02 ETH. Move the sliders to see the rule at work." />
      </section>
      <section className="page">
        <h2>Coming up</h2>
        {loading && !newest && <TicketSkeleton label="Loading events" />}
        {error && <LoadError error={error} onRetry={reload} />}
        {upcoming?.length === 0 && older && <p>The newest events are over.</p>}
        {upcoming?.length === 0 && !older && (
          <EmptyState title="No events yet" action={<a className="button" href="#/organise">Organise an event</a>}>
            When an organiser creates an event, it appears here.
          </EmptyState>
        )}
        {upcoming?.length > 0 && <ul className="tickets">{upcoming.map((event) => <EventTicket key={event.id} event={event} />)}</ul>}
        {older && <ActionButton stage={stage} className="quiet" onClick={showOlder}>Show older events</ActionButton>}
        {moreError && <Notice kind="error">{moreError}</Notice>}
      </section>
    </>
  );
}
