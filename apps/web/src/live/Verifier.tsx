import { useEffect, useState } from 'react';
import type { Address } from 'viem';

import { type Answer, Verdict } from '../Verdict';
import { amount, dateTime } from '../format';
import { vaultAbi } from './abi';
import { Outcome, useAction } from './action';
import { publicClient } from './config';
import { type Session, canDecrypt, decrypt } from './session';

const readProof = (vault: Address, id: bigint) =>
  publicClient.readContract({ address: vault, abi: vaultAbi, functionName: 'incomeProof', args: [id] });

type Props = { session?: Session; vault: Address; initialProof: string; onConnect: () => void };

export function Verifier({ session, vault, initialProof, onConnect }: Props) {
  const [proofInput, setProofInput] = useState(initialProof);
  const [proof, setProof] = useState<Awaited<ReturnType<typeof readProof>>>();
  const [answer, setAnswer] = useState<Answer>();
  const loading = useAction();
  const reading = useAction();

  const load = (input: string) =>
    loading.run(async () => {
      setProof(undefined);
      setAnswer(undefined);
      if (!/^\d{1,20}$/.test(input.trim())) throw new Error('A proof number has only digits.');
      setProof(await readProof(vault, BigInt(input.trim())));
      return '';
    });

  // A shared link opens its proof without a click.
  useEffect(() => {
    if (initialProof) void load(initialProof);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for the proof in the link
  }, []);

  const read = (reader: Session, result: `0x${string}`) =>
    reading.run(async (progress) => {
      progress('Asking the access contract');
      if (!(await canDecrypt(result, reader.account))) {
        setAnswer('UNAUTHORIZED');
        return '';
      }
      progress('Sign once to decrypt the answer');
      const [bit] = await decrypt(reader, vault, [result]);
      setAnswer(bit ? 'VERIFIED' : 'DENIED');
      return '';
    });

  return (
    <div className="role">
      <form
        className="panel public"
        onSubmit={(event) => {
          event.preventDefault();
          void load(proofInput);
        }}
      >
        <h2>What everyone can see</h2>
        <div className="row">
          <label className="field">
            Proof number
            <input
              required
              inputMode="numeric"
              autoComplete="off"
              value={proofInput}
              onChange={(event) => {
                setProofInput(event.target.value);
              }}
            />
          </label>
          <button
            type="submit"
            className={proof ? 'button button-line' : 'button button-ink'}
            disabled={loading.pending}
          >
            Open
          </button>
        </div>
        <Outcome state={loading.state} />
        {proof && (
          <dl>
            <div>
              <dt>Claim</dt>
              <dd className="data">income ≥ {amount(proof.threshold)} cUSDC</dd>
            </div>
            <div>
              <dt>Payslips counted</dt>
              <dd className="data">{proof.payslipCount}</dd>
            </div>
            <div>
              <dt>Oldest payslip</dt>
              <dd>{dateTime(proof.windowStart)}</dd>
            </div>
            <div>
              <dt>Proved</dt>
              <dd>{dateTime(proof.provenAt)}</dd>
            </div>
            <div>
              <dt>Employee</dt>
              <dd className="data">{proof.employee}</dd>
            </div>
            <div>
              <dt>Employer</dt>
              <dd className="data">{proof.employer}</dd>
            </div>
          </dl>
        )}
      </form>

      <div className="panel xray">
        <h2>What you can read</h2>
        <div className="outcome" role="status">
          {answer ? (
            <>
              <Verdict answer={answer} />
              <p>
                {answer === 'UNAUTHORIZED'
                  ? 'This wallet is not the employee or the verifier of this proof.'
                  : 'Trust it only if you know the employer address on this page.'}
              </p>
            </>
          ) : (
            <p>{proof ? 'The answer is one encrypted bit.' : 'Open a proof to read its answer.'}</p>
          )}
        </div>
        <Outcome state={reading.state} />
        {proof &&
          (session ? (
            <button
              type="button"
              className="button button-paper"
              disabled={reading.pending}
              onClick={() => void read(session, proof.result)}
            >
              Read the answer
            </button>
          ) : (
            <button type="button" className="button button-paper" onClick={onConnect}>
              Connect wallet to read
            </button>
          ))}
      </div>
    </div>
  );
}
