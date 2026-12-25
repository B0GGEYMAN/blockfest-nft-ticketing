import { useCallback, useState } from 'react';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from '../components/ActionButton.jsx';
import Scanner from '../components/Scanner.jsx';
import { LoadError } from '../components/Status.jsx';
import { ConnectPrompt } from '../components/WalletBar.jsx';
import { config } from '../lib/config.js';
import { formatDateTime, shortAddress } from '../lib/format.js';
import { useAction, useLoad } from '../lib/hooks.js';

function Result({ result, error }) {
  if (error) {
    return (
      <div className="verdict refuse" role="alert">
        <strong>Do not admit</strong>
        <p>{error}</p>
      </div>
    );
  }
  if (!result) return null;
  const pending = result.status === 'pending';
  return (
    <div className={`verdict ${pending ? 'wait' : 'admit'}`} role="status">
      <strong>{pending ? 'Code is valid, still recording' : 'Admit'}</strong>
      <p>{result.tier === 'vip' ? 'VIP' : 'General'} ticket {result.tokenId} for {result.eventName}, held by {shortAddress(result.holder)}.</p>
      {pending && <p>The network is slow. Check the transaction before admitting: the ticket stays locked meanwhile.</p>}
      {result.transactionHash && <a href={`${config.explorerUrl}/tx/${result.transactionHash}`} target="_blank" rel="noreferrer">View transaction</a>}
    </div>
  );
}

/** Shown without an event in the address. It lists none to pick from, because anybody can copy an event's name. */
function ChooseDoor() {
  const open = (event) => {
    event.preventDefault();
    window.location.hash = `#/door/${new FormData(event.currentTarget).get('number')}`;
  };
  return (
    <section className="page narrow">
      <h1>Door</h1>
      <p>Open the door link that your organiser gave you. Organisers find it on the <a href="#/organise">Organise page</a>.</p>
      <form className="panel" onSubmit={open}>
        <label className="field">
          <span>Or enter the event number</span>
          <input name="number" inputMode="numeric" pattern="[1-9][0-9]*" title="A whole number, such as 12" autoComplete="off" required />
          <small>Ask the organiser for it.</small>
        </label>
        <button className="button quiet">Open the door</button>
      </form>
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
    const admitted = await run(() => client.checkIn(eventId, code.trim()), 'Checking ticket');
    if (admitted) setResult(admitted);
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
        : <button className="button large" disabled={stage !== null} onClick={() => setScanning(true)}>{result || error ? 'Scan next ticket' : 'Start scanning'}</button>}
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
  const { data: event, error, reload } = useLoad(load);

  return (
    <section className="page narrow door">
      <h1>Door of event {id}</h1>
      {error && <LoadError error={error} onRetry={reload}><a className="button quiet" href="#/door">Choose another event</a></LoadError>}
      {!event && !error && <p role="status">Loading the event…</p>}
      {event && (
        <>
          <p className="lead">{event.name}<br />{formatDateTime(event.startTime)}</p>
          <p>Organised by <code className="address">{event.organiser}</code>. Anybody can copy an event's name, so check that the event number and this address are the ones you were given.</p>
          {account ? <Checks eventId={id} /> : <ConnectPrompt>Connect the wallet the organiser authorised for scanning.</ConnectPrompt>}
        </>
      )}
    </section>
  );
}

export default function Door({ param }) {
  return param ? <EventDoor id={param} /> : <ChooseDoor />;
}
