import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { Icon } from '../Icon';
import { Verdict } from '../Verdict';
import { scanUrl, shortAddress, shortHandle } from '../format';
import { type ClaimProps, flipLabel, handleLines, people, salary } from './story';

export const views = { public: 100, split: 50, xray: 0 };
type View = keyof typeof views;

export const isView = (value: string | null): value is View => value !== null && Object.hasOwn(views, value);

const narrowScreen = window.matchMedia('(max-width: 819px)');
const onNarrowChange = (notify: () => void) => {
  narrowScreen.addEventListener('change', notify);
  return () => {
    narrowScreen.removeEventListener('change', notify);
  };
};
/** Narrow screens show one side at a time, so there is no divider. */
const useNarrow = () => useSyncExternalStore(onNarrowChange, () => narrowScreen.matches);

const nearestView = (split: number) =>
  Object.values(views).reduce((best, at) => (Math.abs(at - split) < Math.abs(best - split) ? at : best));

function shownView(split: number, narrow: boolean): View | undefined {
  if (split === views.public) return 'public';
  if (split === views.xray || narrow) return 'xray';
  return split === views.split ? 'split' : undefined;
}

type SplitProps = { split: number; onSplit: (split: number) => void };

export function ViewSwitch({ split, onSplit }: SplitProps) {
  const shown = shownView(split, useNarrow());
  const labels = { public: 'Public BscScan', split: '50:50', xray: 'Verifier X-Ray' };
  return (
    <div className="segments" role="group" aria-label="Who is looking at the proof">
      {(Object.keys(labels) as View[]).map((view) => (
        <button
          key={view}
          type="button"
          data-view={view}
          aria-pressed={shown === view}
          onClick={() => {
            onSplit(views[view]);
          }}
        >
          {labels[view]}
        </button>
      ))}
    </div>
  );
}

type Props = ClaimProps & SplitProps & { outsider: boolean; onOutsider: (outsider: boolean) => void };

export function Stage({ claim, onFlip, split, onSplit, outsider, onOutsider }: Props) {
  const narrow = useNarrow();
  const stage = useRef<HTMLElement>(null);
  const [dragging, setDragging] = useState(false);
  const blocked = outsider && !claim.outsiderCanRead;

  const release = () => {
    if (!dragging) return;
    setDragging(false);
    onSplit(nearestView(split));
  };
  const drag = (event: PointerEvent) => {
    const box = stage.current?.getBoundingClientRect();
    if (!dragging || !box) return;
    onSplit(Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100)));
  };
  const step = (event: KeyboardEvent) => {
    const next = { ArrowLeft: split - 10, ArrowRight: split + 10, Home: 0, End: 100 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSplit(Math.min(100, Math.max(0, next)));
  };

  const shared = (
    <>
      <div>
        <dt>Claim</dt>
        <dd className="data">income ≥ {claim.threshold} cUSDC</dd>
      </div>
      <div>
        <dt>Payslips counted</dt>
        <dd className="data">1</dd>
      </div>
    </>
  );

  // Covered halves leave the tab order and the accessibility tree.
  return (
    <section
      ref={stage}
      className={dragging ? 'stage dragging' : 'stage'}
      data-shown={shownView(split, narrow)}
      style={{ '--split': `${split}%` } as CSSProperties}
      aria-label="The same income proof, seen by the public and by the verifier"
    >
      <div className="layer public" inert={split === 0}>
        <div className="record">
          <h2>Public BscScan view</h2>
          <dl>
            <div>
              <dt>Employee</dt>
              <dd className="data">{shortAddress(people.employee)}</dd>
            </div>
            <div>
              <dt>Verifier</dt>
              <dd className="data">{shortAddress(people.verifier)}</dd>
            </div>
            {shared}
            <div>
              <dt>Salary</dt>
              <dd className="data" title={salary.handle}>
                {shortHandle(salary.handle)}
                <small>HIDDEN (0 bytes exposed)</small>
              </dd>
            </div>
            <div>
              <dt>Answer</dt>
              <dd className="data" title={claim.handle}>
                {shortHandle(claim.handle)}
                <small>ENCRYPTED</small>
              </dd>
            </div>
          </dl>
        </div>
        <div className="answer" inert={split <= 50}>
          <h2>The answer on chain</h2>
          <div>
            <div className="cipher data">{handleLines(claim.handle)}</div>
            <p>
              This is the answer as BscScan shows it: 32 bytes that point to a ciphertext. True and false look alike.{' '}
              <a href={scanUrl('tx', claim.transaction)} target="_blank" rel="noreferrer">
                See this proof on BscScan
              </a>
            </p>
            <button className="button button-ink" type="button" onClick={onFlip}>
              {flipLabel(claim)}
            </button>
          </div>
        </div>
      </div>

      <div className="layer xray" inert={split === 100}>
        <div className="record" inert={!narrow && split >= 50}>
          <h2>The same record</h2>
          <dl>
            <div>
              <dt>Employee</dt>
              <dd className="data">{shortAddress(people.employee)}</dd>
            </div>
            <div>
              <dt>{blocked ? 'You, an outsider' : 'Verifier'}</dt>
              <dd className="data">
                {shortAddress(blocked ? people.outsider : people.verifier)}
                {!blocked && <small>you</small>}
              </dd>
            </div>
            {shared}
            <div>
              <dt>Salary</dt>
              <dd className="data">
                {shortHandle(salary.handle)}
                <small>SEALED, even for {blocked ? 'the verifier' : 'you'}</small>
              </dd>
            </div>
            <div>
              <dt>Answer</dt>
              <dd className="data">
                {blocked ? shortHandle(claim.handle) : String(claim.holds)}
                <small>{blocked ? 'SEALED for you' : '1 bit, decrypted for you'}</small>
              </dd>
            </div>
          </dl>
        </div>
        <div className="answer">
          <h2>{blocked ? 'Outsider view' : 'Verifier X-Ray view'}</h2>
          <div>
            <div role="status">
              <Verdict answer={blocked ? 'UNAUTHORIZED' : claim.holds ? 'VERIFIED' : 'DENIED'} />
              <p className="claim">
                Income ≥ {claim.threshold} cUSDC is {blocked ? 'not yours to read' : String(claim.holds)}
              </p>
              <p>
                {blocked
                  ? "Zama's access contract lists no permission for this address."
                  : 'The verifier gets 1 bit. The salary stays sealed.'}
              </p>
            </div>
            <div className="actions">
              {!blocked && (
                <button className="button button-paper" type="button" onClick={onFlip}>
                  {flipLabel(claim)}
                </button>
              )}
              <button
                className={blocked ? 'button button-paper' : 'button button-ghost'}
                type="button"
                onClick={() => {
                  onOutsider(!blocked);
                }}
              >
                {blocked ? 'Back to the verifier' : 'Read it as an outsider'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        className="divider"
        role="slider"
        tabIndex={0}
        aria-label="Compare the public view with the verifier view"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(split)}
        aria-valuetext={`${Math.round(split)}% public, ${Math.round(100 - split)}% verifier`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={drag}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={step}
      >
        <span>
          <Icon name="drag" />
        </span>
      </div>
    </section>
  );
}
