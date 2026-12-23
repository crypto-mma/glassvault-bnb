/** Fails when bench/results.json, README.md or the web app no longer match the compiled contract. Works offline. */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import {
  type Abi,
  type AbiFunction,
  type Hex,
  formatUnits,
  keccak256,
  toEventSelector,
  toFunctionSelector,
} from 'viem';

import { vaultAbi } from '../apps/web/src/live/abi.js';
import results from '../bench/results.json' with { type: 'json' };
import { SALARY, THRESHOLDS } from '../support/scenario.js';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFile(new URL(path, root), 'utf8');
const readme = await read('README.md');
const artifact = JSON.parse(await read('artifacts/contracts/GlassVault.sol/GlassVault.json')) as {
  abi: Abi;
  bytecode: Hex;
};
const { local, bscTestnet, bscTestnetSimulation } = results;

async function check(name: string, run: () => string | Promise<string>) {
  try {
    console.log(`PASS  ${name}: ${await run()}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

await check('bench ran on this contract', () => {
  assert.equal(results.bytecodeHash, keccak256(artifact.bytecode), 'the contract changed, run make bench');
  return results.measuredAt;
});

await check('reverse checks held', () => {
  assert.equal(local.reverseVerification.length, 5);
  for (const { id, expected, observed, held } of local.reverseVerification) {
    assert.ok(held && observed === expected, `${id} expected "${expected}" and got "${observed}"`);
  }
  return '5 of 5';
});

await check('payroll sizes', () => {
  const max = local.maxEmployeesPerPayroll;
  for (const { employees, ok, first, repeat } of local.batches) {
    assert.equal(ok, employees <= max, `${employees} people`);
    if (!ok) continue;
    assert.ok(first && repeat, `${employees} people has no measurement`);
    assert.ok(Math.max(first.gas, repeat.gas) <= local.transactionGasCap, `${employees} people exceed the gas cap`);
    for (const { hcu, hcuDepth } of [first, repeat]) {
      assert.ok(hcu <= bscTestnetSimulation.hcuLimits.perTransaction, `${employees} people exceed the HCU limit`);
      assert.ok(
        hcuDepth <= bscTestnetSimulation.hcuLimits.depthPerTransaction,
        `${employees} people exceed the HCU depth`,
      );
    }
  }
  return `1 to ${max} people fit in one transaction`;
});

await check('deployment', async () => {
  const { bytecodeHash, vault, payslip, proofs, transactions } = bscTestnet;
  assert.equal(bytecodeHash, results.bytecodeHash, 'the deployed contract is older, run make deploy-testnet');
  assert.equal(results.bscTestnetRecheck.vault, vault, 'run make bench after deploying');
  const submission = await read('submission.yaml');
  for (const line of [`contract_address: '${vault}'`, `deploy_tx: '${transactions.deploy.hash}'`]) {
    assert.ok(submission.includes(line), `submission.yaml lacks ${line}`);
  }
  const { deploy, runPayroll, verifyIncomeAtLeast1, verifyIncomeAtLeast2 } = transactions;
  const links = [deploy, runPayroll, verifyIncomeAtLeast1, verifyIncomeAtLeast2].map(({ hash }) => `tx/${hash}`);
  for (const link of [`address/${vault}`, ...links]) {
    assert.ok(readme.includes(`https://testnet.bscscan.com/${link}`), `README has no link to ${link}`);
  }
  const known = new Set(Object.values(transactions).map(({ hash }) => hash));
  const linked = [...readme.matchAll(/\/tx\/(0x\w+)/g)].map(([, hash]) => hash);
  assert.deepEqual(
    linked.filter((hash) => !known.has(hash)),
    [],
    'README links a transaction that is not in results',
  );

  assert.equal(BigInt(payslip.employeeDecrypts), SALARY);
  const answers = proofs.map(({ threshold, verifierDecrypts }) => [BigInt(threshold), verifierDecrypts]);
  assert.deepEqual(
    answers,
    THRESHOLDS.map((threshold) => [threshold, SALARY >= threshold]),
  );
  const refusals = [payslip.verifierGets, payslip.outsiderGets].flatMap((gets) => Object.values(gets));
  refusals.push(...proofs.map(({ outsiderGets }) => outsiderGets));
  assert.deepEqual([...new Set(refusals)], ['NotEntitledError']);
  return `${vault}, ${refusals.length} of ${refusals.length} unauthorized reads refused`;
});

await check('public data', () => {
  const { amountsFound, thresholdsFound, bytesScanned } = bscTestnet.publicData;
  assert.equal(amountsFound, 0);
  // The thresholds are public, so finding all of them shows that the search works.
  assert.equal(thresholdsFound, bscTestnet.proofs.length);
  return `0 amounts in ${bytesScanned} bytes`;
});

await check('access on BSC Testnet', () => {
  const nobody = { verifier: false, outsider: false };
  const { amountAccess, cumulativeAccess } = bscTestnet.payslip;
  assert.partialDeepStrictEqual(amountAccess, { ...nobody, employee: true });
  assert.partialDeepStrictEqual(cumulativeAccess, { ...nobody, employee: true });
  for (const { resultAccess } of bscTestnet.proofs) {
    assert.deepEqual(resultAccess, { employer: false, employee: true, verifier: true, outsider: false });
  }
  return 'the verifier reads only the answer, the outsider reads nothing';
});

await check('web ABI', () => {
  const types = ({ outputs }: AbiFunction) => JSON.stringify(outputs, ['type', 'name', 'components']);
  for (const item of vaultAbi) {
    const compiled = artifact.abi.find((entry) => 'name' in entry && entry.name === item.name);
    assert.ok(compiled, `${item.name} is not in the contract`);
    if (item.type === 'event') {
      assert.ok(compiled.type === 'event' && toEventSelector(compiled) === toEventSelector(item), item.name);
    } else if (item.type === 'function') {
      assert.ok(compiled.type === 'function', item.name);
      assert.equal(toFunctionSelector(compiled), toFunctionSelector(item), item.name);
      assert.equal(types({ ...compiled, outputs: unnamed(compiled) }), types({ ...item, outputs: unnamed(item) }));
    }
  }
  return `${vaultAbi.length} entries match`;
});

/** Struct fields must match by name and order. The name of a return value itself does not matter. */
function unnamed(item: AbiFunction) {
  return item.outputs.map((output) => ({ ...output, name: '' }));
}

await check('README line references', async () => {
  const references = [...readme.matchAll(/`([\w./-]+\.\w+):(\d+)`/g)];
  const withSymbol = [...readme.matchAll(/`([^`|]+)` \(`([\w./-]+\.\w+):(\d+)`\)/g)];
  assert.ok(references.length > 0, 'README has no file:line references');
  assert.equal(withSymbol.length, references.length, 'every `file:line` needs the text it points at in front of it');
  for (const [, symbol, file, line] of withSymbol) {
    const text = (await read(file)).split('\n')[Number(line) - 1] ?? '';
    assert.ok(text.includes(symbol), `${file}:${line} does not contain "${symbol}"`);
  }
  return `${references.length} point at the right line`;
});

await check('README numbers', () => {
  const known = new Set<string>();
  const commaNumber = /\d{1,3}(?:,\d{3})+(?:\.\d+)?/g;
  const remember = (value: unknown): void => {
    if (typeof value === 'number') known.add(value.toLocaleString('en-US'));
    else if (typeof value === 'string') for (const [number] of value.matchAll(commaNumber)) known.add(number);
    else if (value && typeof value === 'object') Object.values(value).forEach(remember);
  };
  remember(results);
  for (const { threshold } of bscTestnet.proofs) {
    known.add(Number(formatUnits(BigInt(threshold), 6)).toLocaleString('en-US'));
  }
  const used = [...readme.matchAll(commaNumber)].map(([number]) => number);
  assert.ok(used.length > 0, 'README quotes no measured number');
  const stale = used.filter((number) => !known.has(number));
  assert.deepEqual(stale, [], `not in bench/results.json: ${stale.join(', ')}`);
  return `${used.length} come from bench/results.json`;
});

await check('test count', async () => {
  const files = await readdir(new URL('test/', root));
  const sources = await Promise.all(files.map((file) => read(`test/${file}`)));
  const count = sources.join('\n').match(/^\s+void it\('/gm)?.length ?? 0;
  assert.deepEqual(local.contractTests, { passed: count, failed: 0, skipped: 0 }, 'run make bench');
  assert.ok(readme.includes(`${count} contract tests`), `README must say "${count} contract tests"`);
  return `${count} contract tests`;
});
