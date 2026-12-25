import { useWallet } from '../lib/wallet.js';
import { shortAddress } from '../lib/format.js';

export default function WalletBar() {
  const { account, connect, busy } = useWallet();
  if (account) return <span className="account" title={account}><span className="visually-hidden">Connected wallet </span>{shortAddress(account)}</span>;
  return <button className="button small" onClick={connect} disabled={busy}>{busy ? 'Connecting…' : 'Connect wallet'}</button>;
}

/** Shown in place of content that needs a wallet. */
export function ConnectPrompt({ children }) {
  const { connect, busy, client } = useWallet();
  return (
    <div className="empty">
      <h2>Connect your wallet</h2>
      <p>{children}</p>
      <button className="button" onClick={connect} disabled={busy}>{busy ? 'Connecting…' : 'Connect wallet'}</button>
      {!client.hasWallet && <p className="hint">No wallet was found in this browser. Install MetaMask or a similar wallet, then reload this page.</p>}
    </div>
  );
}
