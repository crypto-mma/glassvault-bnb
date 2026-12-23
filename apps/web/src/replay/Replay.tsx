import { type ReactNode, useState } from 'react';

import results from '../../../../bench/results.json';
import { amount, integer, scanUrl, seconds, shortAddress } from '../format';
import { GasChart } from './GasChart';
import { Roles, isRole } from './Roles';
import { Stage, ViewSwitch, isView, views } from './Stage';
import { claims, salary } from './story';

const { bscTestnet, bscTestnetRecheck, local, measuredAt } = results;
const { payslip, proofs, transactions, vault } = bscTestnet;
const { passed, failed, skipped } = local.contractTests;
const blockedAttempts = local.reverseVerification.filter(({ held }) => held).length;

const minute = (iso: string) => iso.slice(0, 16).replace('T', ' ');

function ScanLink({ kind, id }: { kind: 'tx' | 'address'; id: string }) {
  return (
    <a className="data" href={scanUrl(kind, id)} target="_blank" rel="noreferrer">
      {shortAddress(id)}
    </a>
  );
}

const evidence: [ReactNode, string][] = [
  ['Gas per income proof', integer(transactions.verifyIncomeAtLeast1.gas)],
  ['Verifier decryption time', seconds(proofs[0].decryptMilliseconds)],
  ['Contract tests passed', `${passed} / ${passed + failed + skipped}`],
  ['Cheating attempts blocked', `${blockedAttempts} / ${local.reverseVerification.length}`],
  [<ScanLink key="vault" kind="address" id={vault} />, 'Live on BSC Testnet (Chain 97)'],
];

const steps = [
  { step: 'GlassVault deployed', result: `${integer(transactions.deploy.gas)} gas`, hash: transactions.deploy.hash },
  { step: 'Salary paid, encrypted', result: 'Amount hidden', hash: transactions.runPayroll.hash },
  ...claims.map((claim, i) => ({
    step: `Proof: income ≥ ${claim.threshold}`,
    result: `Verifier decrypted ${claim.holds} in ${seconds(proofs[i].decryptMilliseconds)}`,
    hash: claim.transaction,
  })),
];

/** ?claim=false&view=public&role=employee opens a state directly. */
export function Replay() {
  const [query] = useState(() => new URLSearchParams(window.location.search));
  const view = query.get('view');
  const [holds, setHolds] = useState(query.get('claim') !== 'false');
  const [split, setSplit] = useState(isView(view) ? views[view] : views.split);
  const [outsider, setOutsider] = useState(query.get('as') === 'outsider');
  const claim = claims.find((item) => item.holds === holds) ?? claims[0];
  const role = query.get('role');
  const onFlip = () => {
    setHolds(!holds);
  };

  return (
    <>
      <section className="hero" aria-labelledby="headline">
        <h1 id="headline">
          Prove you earn <span className="nowrap">≥ $5,000/mo</span>
          <br />
          without revealing your salary.
        </h1>
        <p className="lead">1 bit to the verifier, 0 bytes to BscScan.</p>
        <ViewSwitch split={split} onSplit={setSplit} />
      </section>

      <Stage
        claim={claim}
        onFlip={onFlip}
        split={split}
        onSplit={setSplit}
        outsider={outsider}
        onOutsider={setOutsider}
      />

      <dl className="evidence" aria-label="Measured evidence">
        {evidence.map(([label, value]) => (
          <div key={value}>
            <dt>{label}</dt>
            <dd className="data">{value}</dd>
          </div>
        ))}
      </dl>

      <Roles initialRole={isRole(role) ? role : 'employer'} claim={claim} onFlip={onFlip} />

      <section className="block" aria-labelledby="chain">
        <h2 id="chain">Check it on BscScan</h2>
        <p>
          These are the transactions this page replays. The employee decrypted {amount(salary.units)} cUSDC in{' '}
          {seconds(payslip.decryptMilliseconds)}. When an outsider asked for the salary, Zama&apos;s relayer refused:{' '}
          <span className="data">{bscTestnetRecheck.relayerRefusesOutsiderWith}</span>
        </p>
        <table className="attacks" data-testid="transactions">
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">Result</th>
              <th scope="col">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {steps.map(({ step, result, hash }) => (
              <tr key={hash}>
                <td>{step}</td>
                <td>{result}</td>
                <td>
                  <ScanLink kind="tx" id={hash} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="block" aria-labelledby="attacks">
        <h2 id="attacks">Five attempts to cheat it</h2>
        <p>Each one runs on Zama&apos;s local stack, and the benchmark fails if any of them gets through.</p>
        <table className="attacks">
          <thead>
            <tr>
              <th scope="col">Attempt</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {local.reverseVerification.map(({ id, attack, observed }) => (
              <tr key={id} data-check={id}>
                <td>{attack}</td>
                <td className="data">{observed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <GasChart />

      <section className="block" aria-labelledby="method">
        <h2 id="method">What is real in this replay</h2>
        <dl className="method">
          <div>
            <dt>From real transactions on BSC Testnet</dt>
            <dd>
              The addresses, encrypted handles, access list and gas, the decrypted salary, and the true and false
              answers. Each value was decrypted with an EIP-712 signature from the account that may read it.
            </dd>
          </div>
          <div>
            <dt>From Zama&apos;s local stack</dt>
            <dd>
              The five cheating attempts and the gas chart. It runs the real access and executor contracts, but computes
              on clear values instead of ciphertext.
            </dd>
          </div>
          <div>
            <dt>From a simulation on BSC Testnet</dt>
            <dd>Only the gas for a first payroll of {results.bscTestnetSimulation.fullBatch.employees} people.</dd>
          </div>
        </dl>
        <p className="data small">
          Paid and decrypted {minute(bscTestnet.measuredAt)} UTC. Everything else measured {minute(measuredAt)} UTC with
          make bench.
        </p>
      </section>
    </>
  );
}
