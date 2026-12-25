import { useCallback } from 'react';
import { formatPayout } from '../lib/format.js';
import { useAction, useLoad } from '../lib/hooks.js';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from './ActionButton.jsx';
import { Notice } from './Status.jsx';

function KeptShare({ share, onClaimed }) {
  const { client, rightNetwork } = useWallet();
  const { stage, error, run } = useAction();
  return (
    <div className="balance">
      <p>{share.eventName} was cancelled after you returned a ticket early. The <strong>{formatPayout(share.amount)}</strong> you gave up is yours again.</p>
      <ActionButton stage={stage} disabled={!rightNetwork} onClick={() => run((onStage) => client.claimKeptShare(share.eventId, onStage).then(onClaimed))}>Claim {formatPayout(share.amount)}</ActionButton>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

/** Claims of the connected wallet after a cancellation, for one event or, without `eventId`, for all of them. */
export default function KeptShares({ eventId, onClaimed }) {
  const { client, account } = useWallet();
  const load = useCallback(async () => {
    if (!account) return [];
    return eventId ? [await client.keptShare(eventId, account)].filter(Boolean) : client.keptShares(account);
  }, [client, account, eventId]);
  const { data, error, reload } = useLoad(load);

  const claimed = (amount) => {
    onClaimed(amount);
    return reload();
  };

  return (
    <>
      {error && <Notice kind="warning">Money from cancelled events could not be checked. {error} <button className="link" onClick={reload}>Try again</button></Notice>}
      {data?.map((share) => <KeptShare key={share.eventId} share={share} onClaimed={claimed} />)}
    </>
  );
}
