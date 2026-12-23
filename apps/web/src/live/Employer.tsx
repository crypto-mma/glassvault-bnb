import { useEffect, useState } from 'react';
import { type Address, type Hex, isAddressEqual, zeroHash } from 'viem';

import results from '../../../../bench/results.json';
import { amount } from '../format';
import { testDollarAbi, tokenAbi, vaultAbi } from './abi';
import { Outcome, useAction } from './action';
import { publicClient } from './config';
import { readAddress, readAmount, shareLink } from './input';
import { type Session, decrypt, send } from './session';

const MAX_PEOPLE = results.local.maxEmployeesPerPayroll;
const TEST_FUNDS = 20_000n * 10n ** 6n;
const PERMISSION_SECONDS = 30 * 24 * 60 * 60;

type TokenState = { token: Address; testDollar?: Address; isOperator: boolean };

async function readToken(vault: Address, account: Address): Promise<TokenState> {
  const token = await publicClient.readContract({ address: vault, abi: vaultAbi, functionName: 'token' });
  const [isOperator, testDollar] = await Promise.all([
    publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'isOperator', args: [account, vault] }),
    // Only wrapped tokens have an underlying one. Without it there is no faucet to offer.
    publicClient.readContract({ address: token, abi: tokenAbi, functionName: 'underlying' }).catch(() => undefined),
  ]);
  return { token, testDollar, isOperator };
}

type Row = { id: number; address: string; salary: string };

export function Employer({ session, vault }: { session: Session; vault: Address }) {
  const [state, setState] = useState<TokenState>();
  const [loadError, setLoadError] = useState(false);
  const [balance, setBalance] = useState<bigint>();
  const [rows, setRows] = useState<Row[]>([{ id: 0, address: '', salary: '' }]);
  const funds = useAction();
  const permission = useAction();
  const payroll = useAction();
  const { account } = session;

  useEffect(() => {
    let current = true;
    readToken(vault, account).then(
      (next) => {
        if (current) setState(next);
      },
      () => {
        if (current) setLoadError(true);
      },
    );
    return () => {
      current = false;
    };
  }, [vault, account]);

  if (loadError) return <p className="sheet">The vault could not be read. Check the network, then reload the page.</p>;
  if (!state) return <p className="sheet">Reading the vault</p>;
  const { token, testDollar, isOperator } = state;

  const showBalance = () =>
    funds.run(async (progress) => {
      progress('Sign once to decrypt your own balance');
      const handle = await publicClient.readContract({
        address: token,
        abi: tokenAbi,
        functionName: 'confidentialBalanceOf',
        args: [account],
      });
      const units = handle === zeroHash ? 0n : BigInt((await decrypt(session, token, [handle]))[0]);
      setBalance(units);
      return `Your confidential balance is ${amount(units)} cUSDC.`;
    });

  const getTestFunds = (dollar: Address) =>
    funds.run(async (progress) => {
      progress('1 of 3: minting test dollars');
      await send(session, { address: dollar, abi: testDollarAbi, functionName: 'mint', args: [account, TEST_FUNDS] });
      progress('2 of 3: approving the wrapper');
      await send(session, { address: dollar, abi: testDollarAbi, functionName: 'approve', args: [token, TEST_FUNDS] });
      progress('3 of 3: wrapping into confidential cUSDC');
      await send(session, { address: token, abi: tokenAbi, functionName: 'wrap', args: [account, TEST_FUNDS] });
      setBalance(undefined);
      return `${amount(TEST_FUNDS)} test cUSDC added.`;
    });

  const allowVault = () =>
    permission.run(async (progress) => {
      progress('Confirm in your wallet');
      const until = Math.floor(Date.now() / 1000) + PERMISSION_SECONDS;
      await send(session, { address: token, abi: tokenAbi, functionName: 'setOperator', args: [vault, until] });
      setState({ ...state, isOperator: true });
      return 'The vault can move your cUSDC for the next 30 days.';
    });

  const pay = () =>
    payroll.run(async (progress) => {
      const payments = rows.map(({ address, salary }, i) => ({
        to: readAddress(address, `Address ${i + 1}`),
        units: readAmount(salary, `Amount ${i + 1}`),
      }));
      if (payments.some(({ to }) => isAddressEqual(to, account))) {
        throw new Error('An employer cannot pay their own address.');
      }
      const total = payments.reduce((sum, { units }) => sum + units, 0n);
      if (balance !== undefined && total > balance) {
        throw new Error(`This payroll needs ${amount(total)} cUSDC and you have ${amount(balance)}.`);
      }
      progress('Encrypting the amounts in your browser');
      const { encryptedValues, inputProof } = await session.sdk.encrypt({
        values: payments.map(({ units }) => ({ type: 'euint64', value: units })),
        contractAddress: vault,
        userAddress: account,
      });
      progress('Confirm the payroll in your wallet');
      await send(session, {
        address: vault,
        abi: vaultAbi,
        functionName: 'runPayroll',
        args: [payments.map(({ to }) => to), encryptedValues as Hex[], inputProof],
      });
      setBalance(undefined);
      return `Paid. Employees can open ${shareLink('employer', account)}`;
    });

  const edit = (id: number, change: Partial<Row>) => {
    setRows(rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  };

  return (
    <div className="sheet">
      <section className="step">
        <h2>Confidential balance</h2>
        <p>A payroll you cannot cover pays zero without an error, because the chain cannot see your balance either.</p>
        <div className="row">
          <button
            type="button"
            className="button button-line"
            disabled={funds.pending}
            onClick={() => void showBalance()}
          >
            Show my balance
          </button>
          {testDollar && (
            <button
              type="button"
              className="button button-line"
              disabled={funds.pending}
              onClick={() => void getTestFunds(testDollar)}
            >
              Get {amount(TEST_FUNDS)} test cUSDC
            </button>
          )}
        </div>
        <Outcome state={funds.state} />
      </section>

      {!isOperator && (
        <section className="step">
          <h2>Let the vault pay for you</h2>
          <p>The vault moves tokens straight from you to each employee. It never holds them.</p>
          <button
            type="button"
            className="button button-ink"
            disabled={permission.pending}
            onClick={() => void allowVault()}
          >
            Allow for 30 days
          </button>
          <Outcome state={permission.state} />
        </section>
      )}

      <form
        className="step"
        onSubmit={(event) => {
          event.preventDefault();
          void pay();
        }}
      >
        <h2>Pay salaries</h2>
        <p>Addresses are public. Amounts are encrypted before they leave this page.</p>
        {rows.map(({ id, address, salary }, i) => (
          <div className="row" key={id}>
            <label className="field address">
              Employee {i + 1} address
              <input
                required
                spellCheck={false}
                autoComplete="off"
                value={address}
                onChange={(event) => {
                  edit(id, { address: event.target.value });
                }}
              />
            </label>
            <label className="field">
              Amount in cUSDC
              <input
                required
                inputMode="decimal"
                autoComplete="off"
                value={salary}
                onChange={(event) => {
                  edit(id, { salary: event.target.value });
                }}
              />
            </label>
            {rows.length > 1 && (
              <button
                type="button"
                className="button button-line"
                aria-label={`Remove employee ${i + 1}`}
                onClick={() => {
                  setRows(rows.filter((row) => row.id !== id));
                }}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        <div className="row">
          <button type="submit" className="button button-ink" disabled={!isOperator || payroll.pending}>
            Encrypt and pay
          </button>
          <button
            type="button"
            className="button button-line"
            disabled={rows.length >= MAX_PEOPLE}
            onClick={() => {
              setRows([...rows, { id: rows[rows.length - 1].id + 1, address: '', salary: '' }]);
            }}
          >
            Add a person
          </button>
        </div>
        {!isOperator && <p className="small">Allow the vault first.</p>}
        <Outcome state={payroll.state} />
      </form>
    </div>
  );
}
