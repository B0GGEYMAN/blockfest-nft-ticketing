import { useCallback } from 'react';
import { formatPayout } from '../lib/format.js';
import { useAction, useLoad } from '../lib/hooks.js';
import { useWallet } from '../lib/wallet.js';
import { ActionButton } from './ActionButton.jsx';
import { Incomplete, Notice } from './Status.jsx';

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
    if (!account) return { found: [], missed: 0 };
    if (!eventId) return client.keptShares(account);
    return { found: [await client.keptShare(eventId, account)].filter(Boolean), missed: 0 };
  }, [client, account, eventId]);
  const { data, error, loading, reload } = useLoad(load);

  const claimed = (amount) => {
    onClaimed(amount);
    return reload();
  };

  return (
    <>
      {error && <Incomplete busy={loading} onRetry={reload}>Money from cancelled events could not be checked. {error}</Incomplete>}
      {data?.missed > 0 && <Incomplete busy={loading} onRetry={reload}>Some events could not be checked for money that is yours after a cancellation.</Incomplete>}
      {data?.found.map((share) => <KeptShare key={share.eventId} share={share} onClaimed={claimed} />)}
    </>
  );
}
