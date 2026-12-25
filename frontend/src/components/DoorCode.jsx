import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { useWallet } from '../lib/wallet.js';
import { useAction, useNow } from '../lib/hooks.js';
import { ActionButton } from './ActionButton.jsx';
import { Notice } from './Status.jsx';

/** One-time QR code for the door. Each code is signed by the wallet and stops working after a minute. */
export default function DoorCode({ tokenId }) {
  const { client, account } = useWallet();
  const [code, setCode] = useState(null);
  const [copied, setCopied] = useState(false);
  const { stage, error, run } = useAction();
  const now = useNow();
  const left = code ? Math.max(0, code.expiresAt - now) : 0;

  const create = () =>
    run(async () => {
      const next = await client.doorCode(tokenId, account);
      const image = await QRCode.toDataURL(next.text, { errorCorrectionLevel: 'L', margin: 2, width: 560, color: { dark: '#1b1464', light: '#ffffff' } });
      setCopied(false);
      setCode({ ...next, image, lifetime: Math.max(1, next.expiresAt - Math.floor(Date.now() / 1000)) });
    }, 'Sign in your wallet');

  // An expired code is removed rather than left on screen to be scanned in vain.
  useEffect(() => {
    if (code && left === 0) setCode(null);
  }, [code, left]);

  const copy = () => navigator.clipboard.writeText(code.text).then(() => setCopied(true), () => setCopied(false));

  return (
    <div className="door-code">
      {code ? (
        <>
          <img src={code.image} width="280" height="280" alt={`Door code for ticket ${tokenId}`} />
          <progress max={code.lifetime} value={left} aria-label="Time left on this code" />
          <p>Works once, for {left} more seconds.</p>
          <button className="link" onClick={copy}>{copied ? 'Code copied' : 'Copy as text for manual entry'}</button>
        </>
      ) : (
        <p>Make a code when you reach the door. It lasts about a minute and works once, so a screenshot is no use to anyone.</p>
      )}
      <ActionButton stage={stage} className={code ? 'quiet' : ''} onClick={create}>{code ? 'Make a new code' : 'Make door code'}</ActionButton>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}
