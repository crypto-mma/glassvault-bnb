/**
 * Deploys GlassVault to BSC Testnet (chain 97) and plays the whole story with real transactions, ciphertexts and
 * EIP-712 user decryptions. Writes the evidence to bench/results.json as `bscTestnet`.
 *
 * The employer key comes from BSC_TESTNET_PRIVATE_KEY. The employee, verifier and outsider keys live only in this
 * process, and their leftover tBNB goes back to the employer at the end. No key is printed or written.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  type Address,
  type Hex,
  type PrivateKeyAccount,
  createWalletClient,
  encodeDeployData,
  encodeFunctionData,
  formatEther,
  getAddress,
  http,
  isHex,
  keccak256,
  parseEther,
  size,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import {
  type Access,
  type Artifact,
  CUSDC,
  RPC_URL,
  USDC,
  aclAbi,
  publicClient,
  scanPublicWords,
  tokenAbi,
} from '../support/live.js';
import { SALARY, THRESHOLDS, USD } from '../support/scenario.js';

const FUNDING = 200_000n * USD;
const GAS_MONEY = parseEther('0.005');
const CONFIRMATIONS = 5; // so every node behind the public RPC has the block before the next step reads it
const DECRYPT_DEADLINE_MS = 5 * 60_000;

const results = new URL('../bench/results.json', import.meta.url);
const artifact = JSON.parse(
  await readFile(new URL('../artifacts/contracts/GlassVault.sol/GlassVault.json', import.meta.url), 'utf8'),
) as Artifact;

function employerFromEnv() {
  const key = process.env.BSC_TESTNET_PRIVATE_KEY?.trim().replace(/^(0x)?/, '0x');
  delete process.env.BSC_TESTNET_PRIVATE_KEY;
  // The message must not repeat the value.
  if (!isHex(key) || size(key) !== 32) throw new Error('BSC_TESTNET_PRIVATE_KEY must hold a 32-byte hex key');
  return privateKeyToAccount(key);
}

const accounts = {
  employer: employerFromEnv(),
  employee: privateKeyToAccount(generatePrivateKey()),
  verifier: privateKeyToAccount(generatePrivateKey()),
  outsider: privateKeyToAccount(generatePrivateKey()),
};
type Role = keyof typeof accounts;
const roles = Object.keys(accounts) as Role[];
const people = Object.fromEntries(roles.map((role) => [role, accounts[role].address])) as Record<Role, Address>;

const walletOf = (account: PrivateKeyAccount) =>
  createWalletClient({ account, chain: bscTestnet, transport: http(RPC_URL) });
const sdks = Object.fromEntries(
  roles.map((role) => [
    role,
    new ZamaSDK(
      createConfig({
        chains: [zamaBscTestnet],
        publicClient,
        walletClient: walletOf(accounts[role]),
        storage: new MemoryStorage(),
        relayers: { [zamaBscTestnet.id]: node() },
        telemetry: 'off',
      }),
    ),
  ]),
) as Record<Role, ZamaSDK>;

type Transaction = { hash: Hex; block: number; gas: number };
const transactions: Record<string, Transaction> = {};
const publicWords: Hex[] = [];

async function send(name: string, from: Role, tx: { to?: Address; data?: Hex; value?: bigint }) {
  const hash = await walletOf(accounts[from]).sendTransaction({ ...tx, gasPrice: await publicClient.getGasPrice() });
  console.log(`SENT  ${name}: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: CONFIRMATIONS });
  assert.equal(receipt.status, 'success', `${name} reverted`);
  transactions[name] = { hash, block: Number(receipt.blockNumber), gas: Number(receipt.gasUsed) };
  if (name === 'runPayroll' || name.startsWith('verifyIncomeAtLeast')) {
    const { input } = await publicClient.getTransaction({ hash });
    publicWords.push(input, ...receipt.logs.flatMap((log) => [log.data, ...log.topics]));
  }
  return receipt;
}

type Target = { handle: Hex; contract: Address };

async function decryptAs(role: Role, { handle, contract }: Target) {
  const sdk = sdks[role];
  await sdk.permits.grantPermit([contract]); // the EIP-712 signature
  const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: contract }]);
  const value = values[handle];
  assert.ok(value !== undefined, `${role} got no value`);
  return value;
}

/** Retries while the coprocessor and the key service catch up with the block that made the ciphertext. */
async function decryptWhenReady(role: Role, target: Target) {
  const started = Date.now();
  for (let attempts = 1; ; attempts += 1) {
    try {
      const value = await decryptAs(role, target);
      return { value, attempts, milliseconds: Date.now() - started };
    } catch (error) {
      console.log(`WAIT  ${role} attempt ${attempts}: ${describe(error)}`);
      if (Date.now() - started > DECRYPT_DEADLINE_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
}

const describe = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message.split('\n')[0]}` : String(error);

/** The error a role gets for a handle it has no right to. Getting a value fails the run. */
async function refusal(role: Role, target: Target) {
  let value;
  try {
    value = await decryptAs(role, target);
  } catch (error) {
    console.log(`HELD  ${role} refused: ${describe(error)}`);
    return error instanceof Error ? error.name : 'UnknownError';
  }
  throw new Error(`${role} decrypted ${target.handle} and got ${value}`);
}

const accessTo = async (handle: Hex) =>
  Object.fromEntries(
    await Promise.all(
      roles.map(async (role) => [
        role,
        await publicClient.readContract({
          address: zamaBscTestnet.aclContractAddress,
          abi: aclAbi,
          functionName: 'persistAllowed',
          args: [handle, people[role]],
        }),
      ]),
    ),
  ) as Access;

/** Also runs after a failure, because the temporary keys disappear with this process. */
async function returnGasMoney() {
  const gasPrice = await publicClient.getGasPrice();
  for (const role of ['employee', 'verifier'] as const) {
    const value = (await publicClient.getBalance({ address: people[role] })) - 21_000n * gasPrice;
    if (value <= 0n) continue;
    const hash = await walletOf(accounts[role]).sendTransaction({ to: people.employer, value, gas: 21_000n, gasPrice });
    await publicClient.waitForTransactionReceipt({ hash, confirmations: CONFIRMATIONS });
  }
}

async function run() {
  assert.equal(await publicClient.getChainId(), 97);
  const [balanceBefore, gasPrice] = await Promise.all([
    publicClient.getBalance({ address: people.employer }),
    publicClient.getGasPrice(),
  ]);
  console.log(`employer ${people.employer} holds ${formatEther(balanceBefore)} tBNB`);

  const deployed = await send('deploy', 'employer', { data: encodeDeployData({ ...artifact, args: [CUSDC] }) });
  assert.ok(deployed.contractAddress, 'the deployment has no contract address');
  const vault = getAddress(deployed.contractAddress);
  console.log(`vault ${vault}`);

  await send('mint', 'employer', {
    to: USDC,
    data: encodeFunctionData({ abi: tokenAbi, functionName: 'mint', args: [people.employer, FUNDING] }),
  });
  await send('approve', 'employer', {
    to: USDC,
    data: encodeFunctionData({ abi: tokenAbi, functionName: 'approve', args: [CUSDC, FUNDING] }),
  });
  await send('wrap', 'employer', {
    to: CUSDC,
    data: encodeFunctionData({ abi: tokenAbi, functionName: 'wrap', args: [people.employer, FUNDING] }),
  });
  await send('setOperator', 'employer', {
    to: CUSDC,
    data: encodeFunctionData({ abi: tokenAbi, functionName: 'setOperator', args: [vault, 2 ** 48 - 1] }),
  });
  await send('fundEmployee', 'employer', { to: people.employee, value: GAS_MONEY });
  await send('fundVerifier', 'employer', { to: people.verifier, value: GAS_MONEY });

  const encryptStarted = Date.now();
  const { encryptedValues, inputProof } = await sdks.employer.encrypt({
    values: [{ type: 'euint64', value: SALARY }],
    contractAddress: vault,
    userAddress: people.employer,
  });
  const encryption = { milliseconds: Date.now() - encryptStarted, inputProofBytes: size(inputProof) };

  const vaultCall = (functionName: string, args: unknown[]) => ({
    to: vault,
    data: encodeFunctionData({ abi: artifact.abi, functionName, args }),
  });
  await send('runPayroll', 'employer', vaultCall('runPayroll', [[people.employee], encryptedValues, inputProof]));

  const read = (functionName: string, args: unknown[]) =>
    publicClient.readContract({ address: vault, abi: artifact.abi, functionName, args });
  const payslip = (await read('payslipOf', [people.employer, people.employee, 0n])) as {
    amount: Hex;
    cumulative: Hex;
  };
  const amount = { handle: payslip.amount, contract: vault };
  const cumulative = { handle: payslip.cumulative, contract: vault };
  const salary = await decryptWhenReady('employee', amount);
  assert.equal(salary.value, SALARY);
  console.log(`PASS  the employee decrypted ${salary.value} in ${salary.milliseconds} ms`);

  const proofs = [];
  for (const [i, threshold] of THRESHOLDS.entries()) {
    const args = [people.employer, threshold, 1, people.verifier];
    await send(`verifyIncomeAtLeast${i + 1}`, 'employee', vaultCall('verifyIncomeAtLeast', args));
    const { result } = (await read('incomeProof', [BigInt(i)])) as { result: Hex };
    const target = { handle: result, contract: vault };
    const answer = await decryptWhenReady('verifier', target);
    assert.equal(answer.value, SALARY >= threshold);
    console.log(`PASS  the verifier decrypted ${answer.value} for ${threshold} in ${answer.milliseconds} ms`);
    proofs.push({
      threshold: threshold.toString(),
      resultHandle: result,
      resultAccess: await accessTo(result),
      verifierDecrypts: answer.value,
      decryptMilliseconds: answer.milliseconds,
      decryptAttempts: answer.attempts,
      outsiderGets: await refusal('outsider', target),
    });
  }

  const balance = {
    handle: await publicClient.readContract({
      address: CUSDC,
      abi: tokenAbi,
      functionName: 'confidentialBalanceOf',
      args: [people.employee],
    }),
    contract: CUSDC,
  };
  // The employee can open both, so the refusals below are about the reader and not about a missing ciphertext.
  assert.equal((await decryptWhenReady('employee', cumulative)).value, SALARY);
  assert.equal((await decryptWhenReady('employee', balance)).value, SALARY);
  const refusals = async (role: Role) => ({
    amount: await refusal(role, amount),
    cumulative: await refusal(role, cumulative),
    balance: await refusal(role, balance),
  });
  const verifierGets = await refusals('verifier');
  const outsiderGets = await refusals('outsider');

  await returnGasMoney();
  const balanceAfter = await publicClient.getBalance({ address: people.employer });

  return {
    method: 'Real transactions, ciphertexts and EIP-712 user decryptions on BSC Testnet. Nothing is simulated.',
    measuredAt: new Date().toISOString(),
    chainId: 97,
    bytecodeHash: keccak256(artifact.bytecode),
    vault,
    token: CUSDC,
    acl: zamaBscTestnet.aclContractAddress,
    gasPriceWei: gasPrice.toString(),
    people,
    transactions,
    encryption,
    payslip: {
      amountHandle: amount.handle,
      amountAccess: await accessTo(amount.handle),
      cumulativeHandle: cumulative.handle,
      cumulativeAccess: await accessTo(cumulative.handle),
      employeeDecrypts: salary.value.toString(),
      decryptMilliseconds: salary.milliseconds,
      decryptAttempts: salary.attempts,
      verifierGets,
      outsiderGets,
    },
    proofs,
    publicData: scanPublicWords(publicWords),
    employerBalanceWei: { before: balanceBefore.toString(), after: balanceAfter.toString() },
  };
}

run().then(
  async (evidence) => {
    const current = JSON.parse(await readFile(results, 'utf8')) as Record<string, unknown>;
    await writeFile(results, `${JSON.stringify({ ...current, bscTestnet: evidence }, null, 2)}\n`);
    console.log(`employer holds ${formatEther(BigInt(evidence.employerBalanceWei.after))} tBNB`);
    console.log('bench/results.json updated');
    process.exit(0); // the SDK keeps worker handles open
  },
  async (error: unknown) => {
    console.error(error);
    await returnGasMoney().catch((failure: unknown) => {
      console.error('leftover tBNB was not returned:', failure);
    });
    process.exit(1);
  },
);
