import { Component, type ReactNode, Suspense, lazy, useState } from 'react';

import results from '../../../bench/results.json';
import { scanUrl } from './format';
import { Replay } from './replay/Replay';

const Live = lazy(() => import('./live/Live'));

type Mode = 'replay' | 'live';

// Links shared from the live app carry ?proof= or ?employer= and must open there.
function initialMode(): Mode {
  const params = new URLSearchParams(window.location.search);
  return params.has('proof') || params.has('employer') || params.get('mode') === 'live' ? 'live' : 'replay';
}

class LiveBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p className="notice" role="alert">
        The BSC Testnet app could not load. Reload the page to try again. The replay still works.
      </p>
    );
  }
}

export function App() {
  const [mode, setMode] = useState(initialMode);
  const show = (next: Mode) => {
    window.history.replaceState(null, '', next === 'live' ? '?mode=live' : window.location.pathname);
    setMode(next);
  };
  const showReplay = () => {
    show('replay');
  };

  return (
    <>
      <header className="top">
        <div className="wrap">
          <div>
            <a className="wordmark" href="/">
              GlassVault
            </a>
            <span className="tagline">1-bit verifiable income proof, backed by real FHEVM payroll</span>
          </div>
          {mode === 'replay' ? (
            <button
              className="button button-line"
              type="button"
              onClick={() => {
                show('live');
              }}
            >
              <span>
                Connect wallet<span className="optional"> (optional)</span>
              </span>
            </button>
          ) : (
            <button className="button button-line" type="button" onClick={showReplay}>
              Back to the replay
            </button>
          )}
        </div>
      </header>

      <main className="wrap">
        {mode === 'replay' ? (
          <Replay />
        ) : (
          <LiveBoundary>
            <Suspense fallback={<p className="notice">Loading the encryption library</p>}>
              <Live />
            </Suspense>
          </LiveBoundary>
        )}
      </main>

      <footer>
        <div className="wrap">
          <p>
            Amounts are hidden. Addresses, times, payslip count and threshold are public. Each proof tells the verifier
            one bit, so two proofs can narrow a salary to a range.
          </p>
          <p>
            On BSC Testnet, payroll uses <code>cUSDCMock</code>, Zama&apos;s official test token with no real value:{' '}
            <code>{results.bscTestnet.token}</code>
          </p>
          <p>
            GlassVault on BSC Testnet:{' '}
            <a href={scanUrl('address', results.bscTestnet.vault)} target="_blank" rel="noreferrer">
              <code>{results.bscTestnet.vault}</code>
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
