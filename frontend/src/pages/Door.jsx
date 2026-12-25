import { useCallback, useState } from 'react';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from '../components/ActionButton.jsx';
import Scanner from '../components/Scanner.jsx';
import { ConnectPrompt } from '../components/WalletBar.jsx';
import { config } from '../lib/config.js';
import { shortAddress } from '../lib/format.js';
import { useAction } from '../lib/hooks.js';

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

export default function Door() {
  const { client, account } = useWallet();
  const { stage, error, run } = useAction();
  const [scanning, setScanning] = useState(false);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);

  const check = useCallback(async (code) => {
    setScanning(false);
    setResult(null);
    const admitted = await run(() => client.checkIn(code.trim()), 'Checking ticket');
    if (admitted) setResult(admitted);
    setText('');
  }, [client, run]);

  const submit = (event) => {
    event.preventDefault();
    check(text);
  };

  if (!account) {
    return (
      <section className="page narrow">
        <h1>Door</h1>
        <ConnectPrompt>Connect the wallet the organiser authorised for scanning.</ConnectPrompt>
      </section>
    );
  }

  return (
    <section className="page narrow door">
      <h1>Door</h1>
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
    </section>
  );
}
