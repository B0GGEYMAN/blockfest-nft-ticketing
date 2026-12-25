import { useState } from 'react';

/** Button that shows the stage of a running action (see useAction). */
export function ActionButton({ stage, disabled, className = '', children, ...props }) {
  return (
    <button className={`button ${className}`} disabled={disabled || stage !== null} aria-busy={stage !== null} {...props}>
      {stage ? `${stage}…` : children}
    </button>
  );
}

/** Two-step button for actions that cannot be undone. */
export function ConfirmButton({ question, confirm, keep, onConfirm, stage, disabled, className = 'quiet', children }) {
  const [asking, setAsking] = useState(false);
  if (!asking && stage === null) {
    return <button className={`button ${className}`} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
  }
  return (
    <div className="confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <ActionButton stage={stage} autoFocus onClick={() => Promise.resolve(onConfirm()).finally(() => setAsking(false))}>{confirm}</ActionButton>
      {stage === null && <button className="button quiet" onClick={() => setAsking(false)}>{keep}</button>}
    </div>
  );
}
