/** Inline message. Errors interrupt screen readers; everything else waits its turn. */
export function Notice({ kind = 'info', children }) {
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

/** Empty or blocked screen with the one thing to do next. */
export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function LoadError({ error, onRetry, children }) {
  return (
    <EmptyState title="This did not load" action={<div className="row"><button className="button" onClick={onRetry}>Try again</button>{children}</div>}>
      <span role="alert">{error}</span>
    </EmptyState>
  );
}

/** Shown with a list when some of it could not be read. `children` says what may be missing. */
export function Incomplete({ busy, onRetry, children }) {
  return (
    <Notice kind="warning">
      {children} <button className="link" disabled={busy} onClick={onRetry}>{busy ? 'Trying again…' : 'Try again'}</button>
    </Notice>
  );
}

export function TicketSkeleton({ count = 3, label }) {
  return (
    <div role="status" aria-label={label}>
      {Array.from({ length: count }, (_, i) => <div key={i} className="ticket skeleton" aria-hidden="true" />)}
    </div>
  );
}
