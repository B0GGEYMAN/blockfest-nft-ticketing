import { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice } from './components/Status.jsx';
import WalletBar from './components/WalletBar.jsx';
import { config, networkName } from './lib/config.js';
import { createDemoClient } from './lib/demoClient.js';
import { useAction, useLoad, useRoute } from './lib/hooks.js';
import { WalletContext } from './lib/wallet.js';
import Door from './pages/Door.jsx';
import EventDetail from './pages/EventDetail.jsx';
import Events from './pages/Events.jsx';
import MyTickets from './pages/MyTickets.jsx';
import Organise from './pages/Organise.jsx';

const NAV = [
  ['events', 'Events'],
  ['tickets', 'My tickets'],
  ['organise', 'Organise'],
  ['door', 'Door'],
];
const PAGES = { events: Events, event: EventDetail, tickets: MyTickets, organise: Organise, door: Door };
const TITLES = { event: 'Event', ...Object.fromEntries(NAV) };

const wantsDemo = () => new URLSearchParams(window.location.search).has('demo');

function Shell({ client, onLeaveDemo }) {
  const [wallet, setWallet] = useState({ account: null, rightNetwork: true });
  const { stage, error, run } = useAction();
  const [page, param] = useRoute();
  const Page = PAGES[page];

  const refresh = useCallback(() => client.walletState().then(setWallet), [client]);
  useEffect(() => {
    // If the wallet does not answer, the page keeps the state it last knew.
    const update = () => refresh().catch(console.warn);
    update();
    return client.watchWallet(update);
  }, [client, refresh]);

  useEffect(() => {
    document.title = `${TITLES[page] ?? 'Page not found'} | BlockFest`;
    window.scrollTo(0, 0);
  }, [page, param]);

  const value = useMemo(
    () => ({
      client,
      ...wallet,
      busy: stage !== null,
      error,
      connect: () => run(() => client.connect().then(refresh)),
      switchNetwork: () => run(() => client.switchNetwork().then(refresh)),
    }),
    [client, wallet, stage, error, run, refresh],
  );

  return (
    <WalletContext.Provider value={value}>
      <a className="skip" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main').focus(); }}>Skip to content</a>
      {client.demo && (
        <div className="demo-bar" role="note">
          <span><strong>Demo.</strong> These events, tickets and payments are made up and exist only in this tab.</span>
          {config.contractAddress && <button className="link" onClick={onLeaveDemo}>Use the live app</button>}
        </div>
      )}
      <header className="site-header">
        <a className="wordmark" href="#/events" aria-label="BlockFest, all events">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M0 0h16v16H0z" fill="#1b1464" /><path d="M16 16h16a16 16 0 0 1-16 16z" fill="#d81e5b" /><path d="M32 0v16H16z" fill="#1b1464" /><circle cx="8" cy="24" r="8" fill="#fff" /></svg>
          BlockFest
        </a>
        <nav aria-label="Main">
          {NAV.map(([key, label]) => (
            <a key={key} href={`#/${key}`} aria-current={page === key || (page === 'event' && key === 'events') ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
        <WalletBar />
      </header>
      {wallet.account && !wallet.rightNetwork && (
        <div className="network-bar" role="alert">
          <span>Your wallet is on another network. BlockFest runs on {networkName}.</span>
          <button className="button small" onClick={value.switchNetwork} disabled={value.busy}>Switch to {networkName}</button>
        </div>
      )}
      {error && <div className="wallet-error"><Notice kind="error">{error}</Notice></div>}
      <main id="main" tabIndex={-1}>
        {Page ? <Page key={`${page}/${param}`} param={param} /> : (
          <section className="page">
            <h1>Page not found</h1>
            <p>Nothing lives at this address.</p>
            <a className="button" href="#/events">See all events</a>
          </section>
        )}
      </main>
      <footer className="site-footer">
        <p>BlockFest runs on a test network. Its contract has not been audited, so do not use it with real money.</p>
      </footer>
    </WalletContext.Provider>
  );
}

function Setup({ onDemo }) {
  return (
    <main className="setup">
      <h1>BlockFest is not connected to a contract yet</h1>
      <p>
        Deploy the contract, put its address in <code>VITE_CONTRACT_ADDRESS</code> and rebuild the app.
        The steps are in <code>docs/deployment.md</code>. Until then you can look around with made-up events.
      </p>
      <button className="button" onClick={onDemo}>Open the demo</button>
    </main>
  );
}

export default function App() {
  const [demo, setDemo] = useState(wantsDemo);

  // ethers is only downloaded for the live app.
  const load = useCallback(async () => {
    if (demo) return createDemoClient();
    if (!config.contractAddress) return null;
    return (await import('./lib/liveClient.js')).createLiveClient();
  }, [demo]);
  const { data: client, error, loading, reload } = useLoad(load);

  const choose = (on) => {
    const url = new URL(window.location.href);
    if (on) url.searchParams.set('demo', '');
    else url.searchParams.delete('demo');
    window.history.replaceState(null, '', url);
    setDemo(on);
  };

  if (error) {
    return (
      <main className="setup">
        <h1>The app did not load</h1>
        <p>{error}</p>
        <button className="button" onClick={reload}>Try again</button>
      </main>
    );
  }
  if (loading) return <p className="setup" role="status">Loading BlockFest…</p>;
  if (!client) return <Setup onDemo={() => choose(true)} />;
  return <Shell client={client} onLeaveDemo={() => choose(false)} />;
}
