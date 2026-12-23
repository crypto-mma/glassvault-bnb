/**
 * Measures GlassVault and writes bench/results.json. The web replay and the README numbers come from that file.
 * The real run on BSC Testnet (`bscTestnet`) comes from scripts/deploy-testnet.ts. It is checked and kept here.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

import { type Hex, keccak256 } from 'viem';
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts';

import previous from '../bench/results.json' with { type: 'json' };
import { checkDeployment } from '../support/deployment.js';
import { deployGlassVault } from '../support/fixture.js';
import { type Artifact, collectLiveEvidence } from '../support/live.js';
import { SALARY, USD } from '../support/scenario.js';

const MAX_BATCH_TRIED = 16;
const root = new URL('../', import.meta.url);
const readJson = async (path: string) => JSON.parse(await readFile(new URL(path, root), 'utf8')) as unknown;

type Vault = Awaited<ReturnType<typeof deployGlassVault>>;

async function attempt(action: () => Promise<unknown>) {
  try {
    await action();
    return 'ALLOWED';
  } catch (error) {
    return error instanceof Error ? error.name : 'UnknownError';
  }
}

/** Gas and HCU for one payroll. "first" pays people with no history, "repeat" pays the same people again. */
async function measureBatch(employeeCount: number) {
  const f = await deployGlassVault();
  await f.fund(f.employer, 1_000_000n * USD);
  const employees = Array.from({ length: employeeCount }, () => privateKeyToAddress(generatePrivateKey()));

  const pay = async () => {
    const { encryptedValues, inputProof } = await f.encryptAmounts(
      employees.map((_, i) => SALARY + BigInt(i)),
      f.employer.account.address,
    );
    const hash = await f.vault.write.runPayroll([employees, [...encryptedValues] as Hex[], inputProof], {
      account: f.employer.account,
    });
    const { gasUsed } = await f.publicClient.getTransactionReceipt({ hash });
    const { globalHCU, maxHCUDepth } = await f.fhevm.computeTransactionHCU(hash);
    return { gas: Number(gasUsed), hcu: globalHCU, hcuDepth: maxHCUDepth };
  };

  let failedRun = 'first';
  try {
    const first = await pay();
    failedRun = 'repeat';
    return { employees: employeeCount, ok: true as const, first, repeat: await pay() };
  } catch (error) {
    const reason = /Transaction gas limit is \d+ and exceeds transaction gas cap of \d+/.exec(String(error))?.[0];
    if (!reason) throw error; // only the gas cap is an expected way to fail
    return { employees: employeeCount, ok: false as const, failedRun, reason };
  }
}

async function measureBatches() {
  const sizes = Array.from({ length: MAX_BATCH_TRIED }, (_, i) => i + 1);
  const results: Awaited<ReturnType<typeof measureBatch>>[] = [];
  // Four local chains at a time keeps memory use modest.
  for (let i = 0; i < sizes.length; i += 4) {
    results.push(...(await Promise.all(sizes.slice(i, i + 4).map(measureBatch))));
  }
  return results;
}

async function payStory(f: Vault) {
  await f.fund(f.employer, 100_000n * USD);
  await f.pay(f.employer, [[f.alice, SALARY]]);
}

/** Five attempts to get a wrong answer or a private number out of the vault. */
async function reverseVerify() {
  const f = await deployGlassVault();
  await payStory(f);
  const ask = async (vault: Vault, employer: Vault['employer'], threshold: bigint) => {
    const { proof } = await vault.prove(vault.alice, employer, threshold, 1);
    return { proof, bit: await vault.decryptBit(proof.result, vault.verifier) };
  };

  const exact = await ask(f, f.employer, SALARY);
  const oneUnitMore = await ask(f, f.employer, SALARY + 1n);
  const inflated = await ask(f, f.employer, 8_000n * USD);

  const { amount, cumulative } = await f.payslip(f.employer, f.alice, 0n);
  const balance = await f.token.read.confidentialBalanceOf([f.alice.account.address]);
  const outsiderResults = await Promise.all([
    attempt(() => f.decryptAmount(amount, f.outsider)),
    attempt(() => f.decryptAmount(cumulative, f.outsider)),
    attempt(() => f.decryptAmount(balance, f.outsider, f.token.address)),
    attempt(() => f.decryptBit(exact.proof.result, f.outsider)),
  ]);
  const refused = outsiderResults.filter((result) => result === 'AclUserDecryptionError').length;

  const unfunded = await deployGlassVault();
  await unfunded.fund(unfunded.employer, 100n * USD);
  await unfunded.pay(unfunded.employer, [[unfunded.alice, 9_000n * USD]]);

  const twoEmployers = await deployGlassVault();
  await twoEmployers.fund(twoEmployers.employer, 100_000n * USD);
  await twoEmployers.fund(twoEmployers.otherEmployer, 100_000n * USD);
  await twoEmployers.pay(twoEmployers.employer, [[twoEmployers.alice, 1_000n * USD]]);
  await twoEmployers.pay(twoEmployers.otherEmployer, [[twoEmployers.alice, 50_000n * USD]]);

  const falseBit = (bit: boolean) => ({ expected: 'false', observed: String(bit), held: !bit });
  return [
    {
      id: 'outsider-reads-everything',
      attack: 'An outsider asks to decrypt the payslip, running total, balance and proof',
      expected: `${outsiderResults.length} of ${outsiderResults.length} refused`,
      observed: `${refused} of ${outsiderResults.length} refused`,
      held: refused === outsiderResults.length,
    },
    { id: 'inflated-claim', attack: 'An employee claims 8,000 after earning 5,200', ...falseBit(inflated.bit) },
    {
      id: 'one-unit-over',
      attack: 'An employee claims 0.000001 more than the exact salary',
      expected: 'exact salary true, one unit more false',
      observed: `exact salary ${exact.bit}, one unit more ${oneUnitMore.bit}`,
      held: exact.bit && !oneUnitMore.bit,
    },
    {
      id: 'unfunded-payroll',
      attack: 'An employer holding only 100 runs a 9,000 payroll, then the employee claims 0.000001',
      ...falseBit((await ask(unfunded, unfunded.employer, 1n)).bit),
    },
    {
      id: 'other-employer',
      attack: 'An employee paid 1,000 here and 50,000 elsewhere claims 1,001 from this employer',
      ...falseBit((await ask(twoEmployers, twoEmployers.employer, 1_001n * USD)).bit),
    },
  ];
}

async function runContractTests() {
  const { stdout } = await promisify(execFile)('npx', ['hardhat', 'test', '--no-compile'], { cwd: root });
  const count = (word: string) => Number(new RegExp(`(\\d+) ${word}`).exec(stdout)?.[1] ?? 0);
  return { passed: count('passing'), failed: count('failing'), skipped: count('skipped') };
}

const artifact = (await readJson('artifacts/contracts/GlassVault.sol/GlassVault.json')) as Artifact;
const versionOf = async (name: string) =>
  ((await readJson(`node_modules/${name}/package.json`)) as { version: string }).version;

if (previous.bscTestnet.bytecodeHash !== keccak256(artifact.bytecode)) {
  throw new Error('the contract changed since it was deployed, run make deploy-testnet first');
}

const started = Date.now();
const [simulation, recheck, batches, reverseVerification, contractTests] = await Promise.all([
  collectLiveEvidence(artifact),
  checkDeployment(artifact),
  measureBatches(),
  reverseVerify(),
  runContractTests(),
]);

const fitting = batches.filter((batch) => batch.ok);
const results = {
  schemaVersion: 1,
  measuredAt: new Date().toISOString(),
  durationSeconds: Math.round((Date.now() - started) / 1000),
  bytecodeHash: keccak256(artifact.bytecode),
  versions: {
    '@fhevm/solidity': await versionOf('@fhevm/solidity'),
    '@openzeppelin/confidential-contracts': await versionOf('@openzeppelin/confidential-contracts'),
    '@zama-fhe/sdk': await versionOf('@zama-fhe/sdk'),
  },
  local: {
    method:
      "Zama's local stack: the real access-control and executor contracts, computing on clear values instead of ciphertext.",
    transactionGasCap: 16_777_216,
    maxEmployeesPerPayroll: Math.max(...fitting.map((batch) => batch.employees)),
    batches,
    reverseVerification,
    contractTests,
  },
  bscTestnetSimulation: simulation,
  bscTestnetRecheck: recheck,
  bscTestnet: previous.bscTestnet,
};

const broken = reverseVerification.filter((check) => !check.held);
if (broken.length > 0) throw new Error(`reverse verification failed: ${broken.map((check) => check.id).join(', ')}`);

await writeFile(new URL('bench/results.json', root), `${JSON.stringify(results, null, 2)}\n`);
for (const batch of batches) {
  console.log(
    batch.ok
      ? `${batch.employees} employees: ${batch.first.gas} gas first, ${batch.repeat.gas} repeat, ${batch.repeat.hcu} HCU`
      : `${batch.employees} employees: ${batch.failedRun} run does not fit. ${batch.reason}`,
  );
}
for (const check of reverseVerification) console.log(`HELD  ${check.id}: ${check.observed}`);
console.log(`bench/results.json written in ${results.durationSeconds} s`);
// The client SDK keeps worker handles open after terminate(), which would hang the process.
process.exit(0);
