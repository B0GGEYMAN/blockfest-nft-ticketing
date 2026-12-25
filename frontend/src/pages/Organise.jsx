import { useCallback, useState } from 'react';
import { SETTLEMENT_DELAY } from '../../../shared/pricing.js';
import { ActionButton, ConfirmButton } from '../components/ActionButton.jsx';
import EventNumberForm from '../components/EventNumberForm.jsx';
import { EmptyState, Incomplete, LoadError, Notice } from '../components/Status.jsx';
import { ConnectPrompt } from '../components/WalletBar.jsx';
import { AppError } from '../lib/errors.js';
import { formatDateTime, formatPayout, nowSeconds, parseEth, shortAddress } from '../lib/format.js';
import { useAction, useLoad } from '../lib/hooks.js';
import { useWallet } from '../lib/wallet.js';

const DAY = 86_400;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function Field({ label, hint, ...props }) {
  return (
    <label className="field">
      <span>{label}</span>
      {props.type === 'textarea' ? <textarea rows="3" {...props} type={undefined} /> : <input autoComplete="off" {...props} />}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function TierFields({ prefix, label, required }) {
  const price = { inputMode: 'decimal', pattern: '\\d+(\\.\\d{1,18})?', title: 'An amount in ETH, such as 0.02' };
  return (
    <fieldset>
      <legend>{label}</legend>
      <Field name={`${prefix}Supply`} label="Seats" type="number" min={required ? 1 : 0} max="1000000" defaultValue={required ? 100 : 0} required hint={required ? undefined : 'Leave at 0 for no VIP seats.'} />
      <Field name={`${prefix}Base`} label="Base price (ETH)" defaultValue={required ? '0.02' : '0.05'} required {...price} hint="The price when half the seats are sold." />
      <Field name={`${prefix}Floor`} label="Lowest price (ETH)" defaultValue={required ? '0.012' : '0.04'} required {...price} />
      <Field name={`${prefix}Cap`} label="Highest price (ETH)" defaultValue={required ? '0.04' : '0.1'} required {...price} />
    </fieldset>
  );
}

/** Read and check the form. Mirrors createEvent's own checks, with messages people can act on. */
function readForm(form) {
  const data = Object.fromEntries(new FormData(form));
  const tier = (prefix, label) => {
    const supply = Number(data[`${prefix}Supply`]);
    const [basePrice, floorPrice, capPrice] = ['Base', 'Floor', 'Cap'].map((name) => parseEth(data[prefix + name]));
    if ([basePrice, floorPrice, capPrice].includes(null)) throw new AppError(`Enter ${label} prices as ETH amounts, such as 0.02.`);
    if (supply && (floorPrice > basePrice || basePrice > capPrice)) {
      throw new AppError(`The ${label} base price must lie between the lowest and highest price.`);
    }
    return { basePrice, floorPrice, capPrice, supply };
  };
  const startTime = Math.floor(new Date(data.start).getTime() / 1000);
  const endTime = Math.floor(new Date(data.end).getTime() / 1000);
  if (startTime <= nowSeconds()) throw new AppError('The event must start in the future.');
  if (endTime <= startTime) throw new AppError('The event must end after it starts.');
  if (endTime - startTime > 30 * DAY) throw new AppError('An event can last at most 30 days.');
  return {
    details: { name: data.name.trim(), venue: data.venue.trim(), description: data.description.trim() },
    metadataURI: data.metadataURI.trim(),
    terms: { startTime, endTime, maxPerWallet: Number(data.maxPerWallet), general: tier('general', 'General'), vip: tier('vip', 'VIP') },
  };
}

function CreateEvent({ onCreated }) {
  const { client, rightNetwork } = useWallet();
  const { stage, error, run } = useAction();

  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const id = await run((onStage) => client.createEvent(readForm(form), onStage));
    if (!id) return;
    form.reset();
    onCreated(id);
  };

  return (
    <form className="panel" onSubmit={submit}>
      <h2>Create an event</h2>
      <p>Dates and prices are fixed once the event exists, because buyers rely on them for refunds.</p>
      <div className="fields">
        <Field name="name" label="Event name" required maxLength={100} />
        <Field name="venue" label="Venue" maxLength={200} />
        <Field name="description" label="Description" type="textarea" maxLength={2000} />
        <Field name="start" label="Starts" type="datetime-local" required />
        <Field name="end" label="Ends" type="datetime-local" required />
        <Field name="maxPerWallet" label="Tickets per wallet" type="number" min="1" max="1000" defaultValue="4" required />
        <TierFields prefix="general" label="General seats" required />
        <TierFields prefix="vip" label="VIP seats" />
        <Field name="metadataURI" label="Metadata address (optional)" pattern="ipfs://.+" title="An address starting with ipfs://" placeholder="ipfs://" hint="Leave empty to have the BlockFest server save the description to IPFS for you." />
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <ActionButton stage={stage} disabled={!rightNetwork} type="submit">Create event</ActionButton>
    </form>
  );
}

function VipList({ event, onChange }) {
  const { client } = useWallet();
  const { stage, error, run } = useAction();
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(null);
  const entries = text.split(/[\s,;]+/).filter(Boolean);
  const bad = entries.filter((entry) => !ADDRESS.test(entry));

  const publish = async () => {
    const size = await run((onStage) => client.publishVipList(event.id, entries, onStage));
    if (!size) return;
    setSaved(size);
    setText('');
    onChange();
  };

  return (
    <section>
      <h4>VIP list</h4>
      <p>{event.vipListPublished ? 'A list is published. Publishing again replaces it.' : 'No list is published, so nobody can buy VIP tickets yet.'}</p>
      <Field label="Wallet addresses" type="textarea" value={text} onChange={(e) => setText(e.target.value)} placeholder="0x…" spellCheck={false} hint="Separate them with spaces, commas or new lines. Only a fingerprint of the list goes on chain." aria-invalid={bad.length > 0} />
      {bad.length > 0 && <Notice kind="warning">Not a wallet address: {bad.slice(0, 3).join(', ')}{bad.length > 3 && ` and ${bad.length - 3} more`}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {saved && <Notice kind="success">VIP list with {saved} {saved === 1 ? 'address' : 'addresses'} published.</Notice>}
      <ActionButton stage={stage} disabled={!entries.length || bad.length > 0} onClick={publish}>Publish VIP list</ActionButton>
    </section>
  );
}

function DoorAccess({ event }) {
  const { client } = useWallet();
  const load = useCallback(() => client.doorServer(event.id), [client, event.id]);
  const { data: server, error: loadError, reload } = useLoad(load);
  const { stage, error, run } = useAction();
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState(null);
  const [active, setActive] = useState(null);
  const [copied, setCopied] = useState(false);
  const link = `${window.location.href.split('#')[0]}#/door/${event.id}`;

  const allow = (button, who, allowed, done) => {
    setActive(button);
    return run(async (onStage) => {
      await client.setScanner(event.id, who, allowed, onStage);
      setMessage(done);
      setAddress('');
      await reload();
    });
  };
  // Only the button that was pressed shows progress; the others wait.
  const progress = (button) => ({ stage: active === button ? stage : null });
  const waiting = stage !== null;

  return (
    <section>
      <h4>Door</h4>
      {loadError && <Notice kind="warning">{loadError}</Notice>}
      {server && (server.authorised
        ? <p>The door server can check in tickets for this event.</p>
        : <>
            <p>The door server ({shortAddress(server.address)}) records check-ins on chain. Authorise it once per event.</p>
            <ActionButton {...progress('server')} disabled={waiting} onClick={() => allow('server', server.address, true, 'Door server authorised.')}>Authorise door server</ActionButton>
          </>)}
      <p>Give your staff your wallet address and this link, which opens the door for this event only: <a href={link}>{link}</a></p>
      <button className="link" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Link copied' : 'Copy door link'}</button>
      <Field label="Staff wallet address" value={address} onChange={(e) => setAddress(e.target.value.trim())} placeholder="0x…" spellCheck={false} hint="Staff wallets can check tickets in for this event. You already can." />
      <div className="row">
        <ActionButton {...progress('add')} disabled={waiting || !ADDRESS.test(address)} onClick={() => allow('add', address, true, 'Staff wallet added.')}>Add staff</ActionButton>
        <ActionButton {...progress('remove')} disabled={waiting || !ADDRESS.test(address)} className="quiet" onClick={() => allow('remove', address, false, 'Staff wallet removed.')}>Remove staff</ActionButton>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
    </section>
  );
}

function Money({ event, onChange }) {
  const { client } = useWallet();
  const load = useCallback(() => client.escrow(event.id), [client, event.id]);
  const { data: escrow, error: loadError, reload } = useLoad(load);
  const { stage, error, run } = useAction();
  const [message, setMessage] = useState(null);
  const settles = event.endTime + Number(SETTLEMENT_DELAY);
  const settled = nowSeconds() >= settles;

  const act = (method, done) =>
    run(async (onStage) => {
      await client[method](event.id, onStage);
      setMessage(done);
      await Promise.all([reload(), onChange()]);
    });

  return (
    <section>
      <h4>Money</h4>
      {loadError && <Notice kind="error">{loadError}</Notice>}
      {escrow !== null && (
        <p>
          <strong>{formatPayout(escrow)}</strong> is held for this event.{' '}
          {event.cancelled ? 'It goes back to ticket holders, because the event was cancelled.' : !settled && `You can collect it from ${formatDateTime(settles)}.`}
        </p>
      )}
      {escrow > 0n && settled && !event.cancelled && <ActionButton stage={stage} onClick={() => act('releaseProceeds', 'Collected. Withdraw it on the My tickets page.')}>Collect {formatPayout(escrow)}</ActionButton>}
      {!event.cancelled && !settled && (
        <ConfirmButton stage={stage} question={`Cancel ${event.name}? Ticket holders get the original price back and you are paid nothing. This cannot be undone.`} confirm="Cancel event" keep="Keep event" onConfirm={() => act('cancelEvent', 'Event cancelled.')}>
          Cancel event
        </ConfirmButton>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
    </section>
  );
}

function ManagedEvent({ event, open, onChange }) {
  const seats = ['general', 'vip'].flatMap((key) => (event.tiers[key] ? [event.tiers[key]] : []));
  const sum = (field) => seats.reduce((total, tier) => total + tier[field], 0n).toString();
  return (
    <details className="panel managed" open={open}>
      <summary>
        <h3>{event.name}</h3>
        <span>{event.cancelled ? 'Cancelled' : formatDateTime(event.startTime)}, {sum('sold')} of {sum('supply')} seats sold</span>
      </summary>
      <div className="managed-body">
        {event.tiers.vip && !event.cancelled && <VipList event={event} onChange={onChange} />}
        {!event.cancelled && <DoorAccess event={event} />}
        <Money event={event} onChange={onChange} />
      </div>
    </details>
  );
}

/** The form, or what to do without the organiser role. It loads by itself, so that it does not wait for the list. */
function CreateOrAsk({ onCreated }) {
  const { client, account } = useWallet();
  const load = useCallback(() => client.isOrganiser(account), [client, account]);
  const { data: allowed, error, loading, reload } = useLoad(load);
  if (error) return <Incomplete busy={loading} onRetry={reload}>It could not be checked whether this wallet can create events. {error}</Incomplete>;
  if (allowed === null) return null;
  if (allowed) return <CreateEvent onCreated={onCreated} />;
  return (
    <EmptyState title="This wallet cannot create events">
      The contract administrator grants the organiser role. Send them this address: <code className="address">{account}</code>
    </EmptyState>
  );
}

function AllEvents() {
  const { client, account } = useWallet();
  const [created, setCreated] = useState(null);
  const load = useCallback(() => client.myEvents(account), [client, account]);
  const { data, error, loading, reload } = useLoad(load);

  return (
    <>
      {created && <Notice kind="success">Event created. <a href={`#/event/${created}`}>See its page</a>, then authorise the door server below.</Notice>}
      {loading && !data && <p role="status">Looking for your events…</p>}
      {error && <LoadError error={error} onRetry={reload} />}
      {data?.missed > 0 && <Incomplete busy={loading} onRetry={reload}>Some events could not be read, and yours may be among them.</Incomplete>}
      {data?.found.length > 0 && (
        <>
          <h2>Your events</h2>
          {data.found.map((event) => <ManagedEvent key={event.id} event={event} onChange={reload} />)}
        </>
      )}
      <EventNumberForm page="organise" label="Open one of your events by its number" hint="The number is at the end of the address of the event's page." button="Open event" />
      <CreateOrAsk onCreated={(id) => { setCreated(id); reload(); }} />
    </>
  );
}

/** One event of the caller, by its number. It needs only that event, so it works when the list is slow or incomplete. */
function OneEvent({ id }) {
  const { client, account } = useWallet();
  const load = useCallback(async () => {
    const event = await client.getEvent(id);
    if (event.organiser !== account) throw new AppError(`Event ${id} belongs to another wallet.`);
    return event;
  }, [client, account, id]);
  const { data: event, error, reload } = useLoad(load);

  return (
    <>
      {!event && !error && <p role="status">Loading event {id}…</p>}
      {error && <LoadError error={error} onRetry={reload} />}
      {event && <ManagedEvent event={event} open onChange={reload} />}
      <p><a href="#/organise">See all your events</a></p>
    </>
  );
}

export default function Organise({ param }) {
  const { account } = useWallet();
  return (
    <section className="page narrow">
      <h1>Organise</h1>
      {!account && <ConnectPrompt>Events belong to the wallet that creates them.</ConnectPrompt>}
      {account && (param ? <OneEvent id={param} /> : <AllEvents />)}
    </section>
  );
}
