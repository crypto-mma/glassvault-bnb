import { type ReactNode, useState } from 'react';

import { scanUrl, shortAddress } from '../format';
import { Employee } from './Employee';
import { Employer } from './Employer';
import { Verifier } from './Verifier';
import { Outcome, useAction } from './action';
import { chain, vaultAddress } from './config';
import { type Session, useSession } from './session';

const tabs = { employer: 'Pay', employee: 'My payslips', verifier: 'Check a proof' };
type Tab = keyof typeof tabs;

const params = new URLSearchParams(window.location.search);

function initialTab(): Tab {
  if (params.has('proof')) return 'verifier';
  return params.has('employer') ? 'employee' : 'employer';
}

export default function Live() {
  const { session, connect } = useSession();
  const [tab, setTab] = useState(initialTab);
  const connecting = useAction();
  const onConnect = () => {
    void connecting.run(async (progress) => {
      progress('Confirm in your wallet');
      await connect();
      return '';
    });
  };

  const withWallet = (panel: (session: Session) => ReactNode) =>
    session ? panel(session) : <p className="sheet">Connect a wallet to use this page.</p>;

  return (
    <div className="live">
      <div className="account">
        <div>
          <h1>{chain.name}</h1>
          {chain.id === 97 && (
            <p className="small">
              Vault{' '}
              <a className="data" href={scanUrl('address', vaultAddress)} target="_blank" rel="noreferrer">
                {shortAddress(vaultAddress)}
              </a>
            </p>
          )}
          <Outcome state={connecting.state} />
        </div>
        {session ? (
          <span className="data" title={session.account} data-testid="account">
            {shortAddress(session.account)}
          </span>
        ) : (
          <button type="button" className="button button-ink" disabled={connecting.pending} onClick={onConnect}>
            Connect wallet
          </button>
        )}
      </div>

      <nav className="segments" aria-label="Role">
        {(Object.keys(tabs) as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key);
            }}
          >
            {tabs[key]}
          </button>
        ))}
      </nav>

      {tab === 'employer' && withWallet((s) => <Employer key={s.account} session={s} vault={vaultAddress} />)}
      {tab === 'employee' &&
        withWallet((s) => (
          <Employee key={s.account} session={s} vault={vaultAddress} initialEmployer={params.get('employer') ?? ''} />
        ))}
      {tab === 'verifier' && (
        <Verifier
          key={session?.account}
          session={session}
          vault={vaultAddress}
          initialProof={params.get('proof') ?? ''}
          onConnect={onConnect}
        />
      )}
    </div>
  );
}
