import { useState } from 'react';
import { type Address, parseEventLogs } from 'viem';

import { amount, dateTime, integer, shortHandle } from '../format';
import { vaultAbi } from './abi';
import { Outcome, useAction } from './action';
import { publicClient } from './config';
import { readAddress, readAmount, shareLink } from './input';
import { type Session, decrypt, send } from './session';

const MOST_SHOWN = 12n;

async function readPayslips(vault: Address, employer: Address, employee: Address) {
  const count = await publicClient.readContract({
    address: vault,
    abi: vaultAbi,
    functionName: 'payslipCountOf',
    args: [employer, employee],
  });
  const shown = count < MOST_SHOWN ? count : MOST_SHOWN;
  const payslips = await Promise.all(
    Array.from({ length: Number(shown) }, async (_, i) => {
      const index = count - shown + BigInt(i);
      const payslip = await publicClient.readContract({
        address: vault,
        abi: vaultAbi,
        functionName: 'payslipOf',
        args: [employer, employee, index],
      });
      return { ...payslip, index };
    }),
  );
  return { employer, count, payslips };
}

type Props = { session: Session; vault: Address; initialEmployer: string };

export function Employee({ session, vault, initialEmployer }: Props) {
  const [employerInput, setEmployerInput] = useState(initialEmployer);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof readPayslips>>>();
  const [amounts, setAmounts] = useState<bigint[]>();
  const [threshold, setThreshold] = useState('');
  const [payslipCount, setPayslipCount] = useState('');
  const [verifier, setVerifier] = useState('');
  const loading = useAction();
  const proving = useAction();

  const load = () =>
    loading.run(async () => {
      const next = await readPayslips(vault, readAddress(employerInput, 'Employer address'), session.account);
      setHistory(next);
      setAmounts(undefined);
      setPayslipCount(String(next.count));
      return next.count === 0n ? 'This employer has not paid you through the vault.' : '';
    });

  const reveal = (payslips: { amount: `0x${string}` }[]) =>
    loading.run(async (progress) => {
      progress('Sign once to decrypt your own payslips');
      const handles = payslips.map((payslip) => payslip.amount);
      setAmounts((await decrypt(session, vault, handles)).map((value) => BigInt(value)));
      return '';
    });

  const prove = (employer: Address) =>
    proving.run(async (progress) => {
      const minimum = readAmount(threshold, 'Minimum income');
      const checker = readAddress(verifier, 'Verifier address');
      if (!/^[1-9]\d{0,8}$/.test(payslipCount)) throw new Error('Payslips to count must be a whole number.');
      progress('Confirm the proof in your wallet');
      const { logs } = await send(session, {
        address: vault,
        abi: vaultAbi,
        functionName: 'verifyIncomeAtLeast',
        args: [employer, minimum, Number(payslipCount), checker],
      });
      const [issued] = parseEventLogs({ abi: vaultAbi, eventName: 'IncomeProofIssued', logs });
      return `Proof ${issued.args.proofId} is ready. Send this link: ${shareLink('proof', String(issued.args.proofId))}`;
    });

  return (
    <div className="sheet">
      <form
        className="step"
        onSubmit={(event) => {
          event.preventDefault();
          void load();
        }}
      >
        <h2>My payslips</h2>
        <div className="row">
          <label className="field address">
            Employer address
            <input
              required
              spellCheck={false}
              autoComplete="off"
              value={employerInput}
              onChange={(event) => {
                setEmployerInput(event.target.value);
              }}
            />
          </label>
          <button
            type="submit"
            className={history ? 'button button-line' : 'button button-ink'}
            disabled={loading.pending}
          >
            Find payslips
          </button>
        </div>
        {history && history.count > 0n && (
          <>
            <table className="payslips">
              <thead>
                <tr>
                  <th scope="col">Paid</th>
                  <th scope="col">Amount in cUSDC</th>
                </tr>
              </thead>
              <tbody>
                {history.payslips.map((payslip, i) => (
                  <tr key={String(payslip.index)}>
                    <td>{dateTime(payslip.paidAt)}</td>
                    <td className="data">{amounts ? amount(amounts[i]) : shortHandle(payslip.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {history.count > MOST_SHOWN && (
              <p className="small">
                Showing the last {integer(MOST_SHOWN)} of {integer(history.count)}.
              </p>
            )}
            {!amounts && (
              <button
                type="button"
                className="button button-ink"
                disabled={loading.pending}
                onClick={() => void reveal(history.payslips)}
              >
                Decrypt my amounts
              </button>
            )}
          </>
        )}
        <Outcome state={loading.state} />
      </form>

      {history && history.count > 0n && (
        <form
          className="step"
          onSubmit={(event) => {
            event.preventDefault();
            void prove(history.employer);
          }}
        >
          <h2>Prove my income</h2>
          <p>
            The minimum and the number of payslips are public. Only you and the verifier can read whether you meet it.
          </p>
          <div className="row">
            <label className="field">
              Minimum in cUSDC
              <input
                required
                inputMode="decimal"
                autoComplete="off"
                value={threshold}
                onChange={(event) => {
                  setThreshold(event.target.value);
                }}
              />
            </label>
            <label className="field">
              Last payslips to count
              <input
                required
                inputMode="numeric"
                autoComplete="off"
                value={payslipCount}
                onChange={(event) => {
                  setPayslipCount(event.target.value);
                }}
              />
            </label>
            <label className="field address">
              Verifier address
              <input
                required
                spellCheck={false}
                autoComplete="off"
                value={verifier}
                onChange={(event) => {
                  setVerifier(event.target.value);
                }}
              />
            </label>
          </div>
          <button type="submit" className="button button-ink" disabled={proving.pending}>
            Create the proof
          </button>
          <Outcome state={proving.state} />
        </form>
      )}
    </div>
  );
}
