import { useCallback, useState } from 'react';
import { CHECK_IN_LEAD } from '../../../shared/pricing.js';
import { useWallet } from '../lib/wallet.js';
import { ActionButton, ConfirmButton } from '../components/ActionButton.jsx';
import BlockArt from '../components/BlockArt.jsx';
import DoorCode from '../components/DoorCode.jsx';
import KeptShares from '../components/KeptShares.jsx';
import { EmptyState, Incomplete, LoadError, Notice, TicketSkeleton } from '../components/Status.jsx';
import { ConnectPrompt } from '../components/WalletBar.jsx';
import { formatDateTime, formatEth, formatPayout } from '../lib/format.js';
import { useAction, useLoad, useMetadata, useNow } from '../lib/hooks.js';
import { tierById } from '../lib/tickets.js';

function status({ event, used }, now) {
  if (event.cancelled) return 'Event cancelled';
  if (used) return 'Used';
  if (now > event.endTime) return 'Event over';
  if (now >= event.startTime - Number(CHECK_IN_LEAD)) return 'Doors open';
  return `Door codes open ${formatDateTime(event.startTime - Number(CHECK_IN_LEAD))}`;
}

function OwnedTicket({ ticket, onRefunded, reload }) {
  const { client, rightNetwork } = useWallet();
  const { stage, error, run } = useAction();
  const [showCode, setShowCode] = useState(false);
  const now = useNow(30);
  const { event, tokenId } = ticket;
  const metadata = useMetadata(client.metadata, event);
  const tier = tierById(ticket.tierId);
  const state = status(ticket, now);
  const canRefund = event.cancelled || ticket.refund > 0n;

  const refund = () =>
    run(async (onStage) => {
      try {
        await onRefunded(ticket, await client.refund(ticket, onStage));
      } catch (error) {
        reload(); // the refund shown on the page may be out of date; the error does not wait for it
        throw error;
      }
    });

  return (
    <li>
      <div className={`ticket owned${ticket.used || event.cancelled ? ' void' : ''}`}>
        <BlockArt seed={event.id} muted={ticket.used || event.cancelled} />
        <div className="ticket-body">
          <h2><a href={`#/event/${event.id}`}>{event.name}</a></h2>
          <p>{formatDateTime(event.startTime)}</p>
          {metadata?.venue && <p>{metadata.venue}</p>}
          <p className="when">{state}</p>
        </div>
        <div className={`stub ${tier.key}`}>
          <strong>{tier.label}</strong>
          <span>Ticket {tokenId}</span>
          <span>Original price {formatEth(ticket.paid)}</span>
        </div>
      </div>
      <div className="ticket-actions">
        {state === 'Doors open' && (
          <button className="button" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>{showCode ? 'Hide door code' : 'Show door code'}</button>
        )}
        {canRefund && (
          <ConfirmButton
            stage={stage}
            question={`Return ticket ${tokenId} for ${formatPayout(ticket.refund)}? The ticket is destroyed and cannot be restored.${event.cancelled ? '' : ` Not cancelled on chain. If it is cancelled, you get the ticket's full original price, ${formatPayout(ticket.paid)}.`}`}
            confirm="Return ticket"
            keep="Keep ticket"
            disabled={!rightNetwork}
            onConfirm={refund}
          >
            Return for {formatPayout(ticket.refund)}
          </ConfirmButton>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {showCode && state === 'Doors open' && <DoorCode tokenId={tokenId} />}
    </li>
  );
}

function Balance({ amount, onWithdrawn }) {
  const { client, account } = useWallet();
  const { stage, error, run } = useAction();
  return (
    <div className="balance">
      <p><strong>{formatPayout(amount)}</strong> from refunds or events is waiting for you.</p>
      <ActionButton stage={stage} onClick={() => run((onStage) => client.withdraw(account, onStage).then(onWithdrawn))}>Withdraw to my wallet</ActionButton>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

export default function MyTickets() {
  const { client, account } = useWallet();
  const [message, setMessage] = useState(null);
  // Two loads, so that neither the tickets nor the balance can hide the other.
  const tickets = useLoad(useCallback(async () => account && client.myTickets(account), [client, account]));
  const credit = useLoad(useCallback(async () => account && client.credits(account), [client, account]));
  const { reload: reloadTickets } = tickets;
  const { reload: reloadCredit } = credit;
  const reload = useCallback(() => Promise.all([reloadTickets(), reloadCredit()]), [reloadTickets, reloadCredit]);

  const refunded = useCallback((ticket, amount) => {
    setMessage(`Ticket ${ticket.tokenId} returned. ${formatPayout(amount)} is ready to withdraw.`);
    return reload();
  }, [reload]);
  const claimed = useCallback((amount) => {
    setMessage(`${formatPayout(amount)} claimed. It is ready to withdraw.`);
    return reload();
  }, [reload]);
  const withdrawn = useCallback(() => {
    setMessage('Withdrawn to your wallet.');
    return reload();
  }, [reload]);

  return (
    <section className="page">
      <h1>My tickets</h1>
      {!account && <ConnectPrompt>Your tickets are held by your wallet, so connect it to see them.</ConnectPrompt>}
      {message && <Notice kind="success">{message}</Notice>}
      {credit.data > 0n && <Balance amount={credit.data} onWithdrawn={withdrawn} />}
      {credit.error && <Incomplete busy={credit.loading} onRetry={reloadCredit}>Your balance could not be read. {credit.error}</Incomplete>}
      <KeptShares onClaimed={claimed} />
      {account && tickets.loading && !tickets.data && <TicketSkeleton count={2} label="Loading your tickets" />}
      {tickets.error && <LoadError error={tickets.error} onRetry={reload} />}
      {tickets.data?.missed > 0 && <Incomplete busy={tickets.loading} onRetry={reload}>{tickets.data.missed} of your tickets could not be read.</Incomplete>}
      {tickets.data?.found.length === 0 && tickets.data.missed === 0 && (
        <EmptyState title="No tickets in this wallet" action={<a className="button" href="#/events">See all events</a>}>
          Tickets you buy or receive show up here.
        </EmptyState>
      )}
      {tickets.data?.found.length > 0 && (
        <ul className="tickets">{tickets.data.found.map((ticket) => <OwnedTicket key={ticket.tokenId} ticket={ticket} onRefunded={refunded} reload={reload} />)}</ul>
      )}
    </section>
  );
}
