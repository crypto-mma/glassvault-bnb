import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';

import results from '../../../../bench/results.json';
import { Icon } from '../Icon';
import { Verdict } from '../Verdict';
import { integer, money, scanUrl, seconds, shortAddress, shortHandle } from '../format';
import { type ClaimProps, flipLabel, handleLines, people, salary } from './story';

const { payslip, transactions } = results.bscTestnet;
const labels = { employer: 'Employer', employee: 'Employee', verifier: 'Verifier' };
export type Role = keyof typeof labels;
const roles = Object.keys(labels) as Role[];

export const isRole = (value: string | null): value is Role => roles.some((role) => role === value);

function Waiting({ children }: { children: ReactNode }) {
  return (
    <p className="waiting">
      <Icon name="lock" />
      {children}
    </p>
  );
}

function Employer() {
  const [paid, setPaid] = useState(false);
  return (
    <>
      <div className="panel public">
        <h3>Encrypt and pay salary</h3>
        <p>The amount is encrypted before it leaves your browser.</p>
        <dl>
          <div>
            <dt>Employee</dt>
            <dd className="data">{shortAddress(people.employee)}</dd>
          </div>
          <div>
            <dt>Amount</dt>
            <dd className="data">{money(salary.units)} cUSDC</dd>
          </div>
        </dl>
        <button
          className="button button-ink"
          type="button"
          onClick={() => {
            setPaid(!paid);
          }}
        >
          {paid ? 'Start over' : 'Encrypt and pay'}
        </button>
      </div>
      <div className="panel public">
        <h3>What BscScan records</h3>
        <div className="outcome" role="status">
          {paid ? (
            <>
              <div className="cipher data">{handleLines(salary.handle)}</div>
              <p>Amount: HIDDEN (0 bytes exposed)</p>
            </>
          ) : (
            <Waiting>Nothing yet. The amount is only in your browser.</Waiting>
          )}
        </div>
        <p className="note">
          Replay of{' '}
          <a href={scanUrl('tx', transactions.runPayroll.hash)} target="_blank" rel="noreferrer">
            a real payment on BSC Testnet
          </a>
          . It used <span className="data">{integer(transactions.runPayroll.gas)}</span> gas.
        </p>
      </div>
    </>
  );
}

function Employee() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="panel public">
        <h3>Decrypt your private payslip</h3>
        <p>Only you and your employer can decrypt this amount.</p>
        <dl>
          <div>
            <dt>Paid by</dt>
            <dd className="data">{shortAddress(people.employer)}</dd>
          </div>
          <div>
            <dt>Amount on chain</dt>
            <dd className="data">{shortHandle(salary.handle)}</dd>
          </div>
        </dl>
        <button
          className="button button-ink"
          type="button"
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Seal it again' : 'Decrypt my payslip'}
        </button>
      </div>
      <div className="panel xray">
        <h3>What you see</h3>
        <div className="outcome" role="status">
          {open ? (
            <>
              <div className="big data">
                {money(salary.units)} <small>cUSDC</small>
              </div>
              <p>Readable by you and your employer. Not by the verifier.</p>
            </>
          ) : (
            <Waiting>Sealed. Decrypt it to read the amount.</Waiting>
          )}
        </div>
        <p className="note">
          Replay of a real decryption on BSC Testnet. It took {seconds(payslip.decryptMilliseconds)}.
        </p>
      </div>
    </>
  );
}

function Verifier({ claim, onFlip }: ClaimProps) {
  return (
    <>
      <div className="panel public">
        <h3>Check a claim, then break it</h3>
        <p>The employee picks a threshold and names you. This payslip cannot support a claim of 8,000.</p>
        <dl>
          <div>
            <dt>Claim</dt>
            <dd className="data">income ≥ {claim.threshold} cUSDC</dd>
          </div>
          <div>
            <dt>Payslips counted</dt>
            <dd className="data">1</dd>
          </div>
        </dl>
        <button className="button button-ink" type="button" onClick={onFlip}>
          {flipLabel(claim)}
        </button>
      </div>
      <div className="panel xray">
        <h3>What you receive</h3>
        <div className="outcome" role="status">
          <Verdict answer={claim.holds ? 'VERIFIED' : 'DENIED'} />
        </div>
        <dl>
          <div>
            <dt>Answer</dt>
            <dd className="data">
              {Number(claim.holds)} ({String(claim.holds)})
            </dd>
          </div>
          <div>
            <dt>Salary leaked</dt>
            <dd className="data">0 bytes</dd>
          </div>
        </dl>
      </div>
    </>
  );
}

export function Roles({ initialRole, claim, onFlip }: ClaimProps & { initialRole: Role }) {
  const [role, setRole] = useState(initialRole);
  const tabs = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    const index = (roles.indexOf(role) + step + roles.length) % roles.length;
    setRole(roles[index]);
    tabs.current?.querySelectorAll('button')[index].focus();
  };

  return (
    <section className="roles" aria-labelledby="roles-title">
      <header>
        <h2 id="roles-title">One payslip, three views</h2>
        <div ref={tabs} className="segments" role="tablist" aria-labelledby="roles-title" onKeyDown={move}>
          {roles.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`tab-${key}`}
              aria-controls="role-panel"
              aria-selected={role === key}
              tabIndex={role === key ? 0 : -1}
              onClick={() => {
                setRole(key);
              }}
            >
              {labels[key]}
            </button>
          ))}
        </div>
      </header>
      <div className="role" role="tabpanel" id="role-panel" aria-labelledby={`tab-${role}`}>
        {role === 'employer' && <Employer />}
        {role === 'employee' && <Employee />}
        {role === 'verifier' && <Verifier claim={claim} onFlip={onFlip} />}
      </div>
    </section>
  );
}
