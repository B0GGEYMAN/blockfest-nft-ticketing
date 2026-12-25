import { useCallback, useState } from 'react';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from '../components/ActionButton.jsx';
import EventNumberForm from '../components/EventNumberForm.jsx';
import Scanner from '../components/Scanner.jsx';
import { Incomplete } from '../components/Status.jsx';
import { ConnectPrompt } from '../components/WalletBar.jsx';
import { config } from '../lib/config.js';
import { formatDateTime, shortAddress } from '../lib/format.js';
import { useAction, useLoad } from '../lib/hooks.js';

/** What staff do with the guest. Only a clear yes admits, and only a clear no turns somebody away. */
function Result({ result, error }) {
  if (error) {
    return (
      <div className="verdict wait" role="alert">
        <strong>Not checked. Scan again.</strong>
        <p>{error}</p>
        <p>If the ticket then counts as used, this scan may have gone through after all. Ask the organiser before you turn the guest away.</p>
      </div>
    );
  }
  if (!result) return null;
  const ticket = <p>{result.tier === 'vip' ? 'VIP' : 'General'} ticket {result.tokenId} for {result.eventName}, held by {result.holder && shortAddress(result.holder)}.</p>;
  const transaction = result.transactionHash && <a href={`${config.explorerUrl}/tx/${result.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a>;
  if (result.status === 'admitted') return <div className="verdict admit" role="status"><strong>Admit</strong>{ticket}{transaction}</div>;
  if (result.status === 'pending') {
    return (
      <div className="verdict wait" role="status">
        <strong>Wait: the code is valid, but the check-in is not recorded yet</strong>
        {ticket}
        <p>The network is slow. Open the transaction and admit the guest once it has succeeded. Do not scan again, because the ticket then counts as used.</p>
        {transaction}
      </div>
    );
  }
  return (
    <div className="verdict refuse" role="alert">
      <strong>Do not admit</strong>
      <p>{result.message}</p>
    </div>
  );
}

/** Shown without an event in the address. It lists none to pick from, because anybody can copy an event's name. */
function ChooseDoor() {
  return (
    <section className="page narrow">
      <h1>Door</h1>
      <p>Open the door link that your organiser gave you. Organisers find it on the <a href="#/organise">Organise page</a>.</p>
      <EventNumberForm page="door" label="Or enter the event number" hint="Ask the organiser for it." button="Open the door" />
    </section>
  );
}

/** Scans codes for one event. The server refuses codes for any other. */
function Checks({ eventId }) {
  const { client } = useWallet();
  const { stage, error, run } = useAction();
  const [scanning, setScanning] = useState(false);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);

  const check = useCallback(async (code) => {
    setScanning(false);
    setResult(null);
    const answer = await run(() => client.checkIn(eventId, code.trim()), 'Checking ticket');
    if (answer) setResult(answer);
    setText('');
  }, [client, eventId, run]);

  const submit = (event) => {
    event.preventDefault();
    check(text);
  };

  return (
    <>
      <p>Scan the code on the guest's ticket page. A check-in is recorded on chain, so it can take a few seconds.</p>
      {stage ? <p className="verdict wait" role="status"><strong>{stage}…</strong></p> : <Result result={result} error={error} />}
      {scanning
        ? <Scanner onCode={check} onStop={() => setScanning(false)} />
        : <button className="button large" disabled={stage !== null} onClick={() => setScanning(true)}>{error ? 'Scan again' : result ? 'Scan next ticket' : 'Start scanning'}</button>}
      <form className="panel" onSubmit={submit}>
        <label className="field">
          <span>Or paste the code</span>
          <textarea rows="3" value={text} onChange={(event) => setText(event.target.value)} placeholder="BF1.…" spellCheck={false} required />
          <small>Guests can copy it from their ticket page if the camera does not work.</small>
        </label>
        <ActionButton stage={stage} className="quiet" type="submit">Check code</ActionButton>
      </form>
    </>
  );
}

function EventDoor({ id }) {
  const { client, account } = useWallet();
  const load = useCallback(() => client.getEvent(id), [client, id]);
  const { data: event, error, loading, reload } = useLoad(load);

  // Scanning does not wait for the name and organiser: they come from this phone's own network node, while the server
  // checks every code against the event number.
  return (
    <section className="page narrow door">
      <h1>Door of event {id}</h1>
      <div className="door-event">
        {event && <p><strong>{event.name}</strong>, {formatDateTime(event.startTime)}<br />Organised by <code className="address">{event.organiser}</code></p>}
        {!event && !error && <p role="status">Loading the event's name and organiser…</p>}
        {error && <Incomplete busy={loading} onRetry={reload}>The event's name and organiser could not be loaded. {error}</Incomplete>}
        <p>Anybody can copy an event's name, so check that the event number and the organiser's address are the ones you were given.</p>
      </div>
      {account ? <Checks eventId={id} /> : <ConnectPrompt>Connect the wallet the organiser authorised for scanning.</ConnectPrompt>}
    </section>
  );
}

export default function Door({ param }) {
  return param ? <EventDoor id={param} /> : <ChooseDoor />;
}
