import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { explain } from './errors.js';
import { nowSeconds } from './format.js';

const subscribeToHash = (onChange) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};

/** Current route from the URL hash: #/event/3 becomes ['event', '3']. */
export function useRoute() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const [page = '', param] = hash.replace(/^#\/?/, '').split('/');
  return [page || 'events', param];
}

/**
 * Load data and expose { data, error, loading, reload }. Results of an outdated load are dropped, and
 * a failed reload keeps the data that is already there.
 * `load` must be memoised with useCallback; pass null to load nothing yet.
 */
export function useLoad(load) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(0);
  const current = useRef(null); // the `load` whose data belongs on the page

  const reload = useCallback(async () => {
    // An action started before `load` changed, for example by another wallet, still holds the old reload.
    if (load !== current.current) return;
    const ticket = ++latest.current;
    if (!load) return setState({ data: null, error: null, loading: false });
    setState((previous) => ({ ...previous, error: null, loading: true }));
    try {
      const data = await load();
      if (ticket === latest.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (ticket === latest.current) setState((previous) => ({ data: previous.data, error: explain(error), loading: false }));
    }
  }, [load]);

  useEffect(() => {
    current.current = load;
    setState({ data: null, error: null, loading: true });
    reload();
    return () => {
      latest.current += 1;
    };
  }, [load, reload]);

  return { ...state, reload };
}

/**
 * Venue and description of an event. Null until they have loaded, which can take seconds, or if there are none.
 * `load` is the client's `metadata` or `listedMetadata`.
 */
export function useMetadata(load, event) {
  const [metadata, setMetadata] = useState(null);
  useEffect(() => {
    if (!event) return;
    let current = true;
    load(event).then((found) => current && found && setMetadata(found));
    return () => {
      current = false;
    };
  }, [load, event]);
  return metadata;
}

/**
 * Run one user action at a time: { stage, error, run }. `stage` is the progress text, or null when idle.
 * `run` resolves to the action's result, or undefined if it failed.
 */
export function useAction() {
  const [stage, setStage] = useState(null);
  const [error, setError] = useState(null);
  const run = useCallback(async (action, startingStage = 'Working') => {
    setError(null);
    setStage(startingStage);
    try {
      return await action(setStage);
    } catch (failure) {
      setError(explain(failure));
    } finally {
      setStage(null);
    }
  }, []);
  return { stage, error, run };
}

/** Unix time in seconds, re-rendering every `interval` seconds. */
export function useNow(interval = 1) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), interval * 1000);
    return () => clearInterval(timer);
  }, [interval]);
  return now;
}
