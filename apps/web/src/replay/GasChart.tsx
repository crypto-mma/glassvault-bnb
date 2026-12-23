import { useState } from 'react';

import results from '../../../../bench/results.json';
import { integer } from '../format';

const { batches, maxEmployeesPerPayroll, transactionGasCap } = results.local;
const { fullBatch } = results.bscTestnetSimulation;
// "repeat" pays people who already have payslips. It costs more than a first payment, so it sets the limit.
const bars = batches.flatMap(({ employees, repeat }) => (repeat ? [{ employees, gas: repeat.gas }] : []));

const percent = (gas: number) => `${(gas / transactionGasCap) * 100}%`;
const millions = (gas: number) => `${(gas / 1e6).toFixed(1)}M`;

export function GasChart() {
  const [active, setActive] = useState(bars.length - 1);
  const shown = bars[active];

  return (
    <section className="block" aria-labelledby="gas">
      <h2 id="gas">One transaction pays up to {maxEmployeesPerPayroll} people</h2>
      <p>
        <span data-testid="gas-readout">{integer(shown.gas)}</span> gas for {shown.employees}{' '}
        {shown.employees === 1 ? 'person' : 'people'}, or {integer(Math.round(shown.gas / shown.employees))} each.
      </p>
      <div className="chart">
        <div className="cap">
          <span>Gas cap per transaction, {millions(transactionGasCap)}</span>
        </div>
        <ol className="bars" aria-label="Gas by number of people paid">
          {bars.map(({ employees, gas }, i) => (
            <li key={employees}>
              <button
                type="button"
                aria-pressed={active === i}
                aria-label={`${employees} paid, ${integer(gas)} gas`}
                onPointerEnter={() => {
                  setActive(i);
                }}
                onFocus={() => {
                  setActive(i);
                }}
                onClick={() => {
                  setActive(i);
                }}
              >
                <span className="bar" style={{ height: percent(gas) }} />
              </button>
              <span className="tick">{employees}</span>
            </li>
          ))}
        </ol>
        <p className="axis">People paid in one transaction</p>
      </div>
      <p className="small">
        Measured on Zama&apos;s local stack, whose contracts use more gas than the deployed ones. A first payroll for{' '}
        {fullBatch.employees} people on BSC Testnet used {integer(fullBatch.gas)} gas in simulation.
      </p>
    </section>
  );
}
