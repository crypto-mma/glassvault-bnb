/**
 * Evidence from Zama Protocol on BSC Testnet (chain 97), collected without spending tBNB.
 *
 * Amounts are encrypted with the real relayer. Deploy, funding, payroll and income proofs then run against live chain
 * state through eth_simulateV1, so the deployed Zama contracts execute for real, including the coprocessor signature
 * check on the encrypted inputs. Nothing is broadcast, so no ciphertext is computed and these results cannot be
 * decrypted. KMS decryption is checked separately, on a handle someone else already made public.
 */
import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import {
  type Abi,
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeFunctionResult,
  encodeDeployData,
  encodeFunctionData,
  getContractAddress,
  http,
  parseAbi,
  parseAbiItem,
  parseEther,
  size,
  toHex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { SALARY, THRESHOLDS, USD } from './scenario.js';

export const RPC_URL = process.env.BSC_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com';
const EXECUTOR: Address = '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08';
const HCU_LIMIT: Address = '0x7bDfa66E82659de3e47C6bc69E97B82f7142441E';
export const CUSDC: Address = '0xbD875FBC6048461f703691793049Da082CeF9e78';
export const USDC: Address = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const FULL_BATCH = 14;

export const tokenAbi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function setOperator(address operator, uint48 until)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);
const hcuAbi = parseAbi([
  'function isAllowlistActivated() view returns (bool)',
  'function getMaxHCUPerTx() view returns (uint48)',
  'function getMaxHCUDepthPerTx() view returns (uint48)',
]);
export const aclAbi = parseAbi(['function persistAllowed(bytes32 handle, address account) view returns (bool)']);
// A changed signature either recovers to no address or to one that is not a coprocessor signer.
const signatureErrors = parseAbi(['error ECDSAInvalidSignature()', 'error InvalidSigner(address signer)']);

export type Artifact = { abi: Abi; bytecode: Hex };
type Call = { from: Address; to?: Address; data: Hex };
type Steps = Record<string, Call>;
type SimulatedCall = {
  status: Hex;
  gasUsed: Hex;
  returnData: Hex;
  logs: { data: Hex; topics: Hex[] }[];
  error?: { message: string; data?: Hex };
};
type Encrypted = { amounts: readonly Hex[]; inputProof: Hex };
/** Who may ask Zama's key service to decrypt a handle, read from the deployed ACL contract. */
export type Access = { employer: boolean; employee: boolean; verifier: boolean; outsider: boolean };

export const publicClient = createPublicClient({ chain: bscTestnet, transport: http(RPC_URL) });

// Throwaway keys. They hold nothing and exist only to bind the encrypted inputs to a sender.
const throwaway = () => privateKeyToAccount(generatePrivateKey());
const employer = throwaway();
const people = {
  employer: employer.address,
  employee: throwaway().address,
  verifier: throwaway().address,
  outsider: throwaway().address,
};
const vault = getContractAddress({ from: people.employer, nonce: 0n });

async function simulate(steps: Steps, blockNumber: bigint) {
  const balance = toHex(parseEther('1'));
  const [block] = await publicClient.request<{
    Method: 'eth_simulateV1';
    Parameters: unknown[];
    ReturnType: [{ calls: SimulatedCall[] }];
  }>({
    method: 'eth_simulateV1',
    params: [
      {
        blockStateCalls: [
          {
            stateOverrides: { [people.employer]: { balance }, [people.employee]: { balance } },
            calls: Object.values(steps),
          },
        ],
      },
      toHex(blockNumber),
    ],
  });
  return Object.fromEntries(Object.keys(steps).map((name, i) => [name, block.calls[i]]));
}

function requireSuccess(calls: Record<string, SimulatedCall>) {
  for (const [name, call] of Object.entries(calls)) {
    if (call.status !== '0x1') throw new Error(`${name} reverted: ${call.error?.message} ${call.returnData}`);
  }
  return calls;
}

function setupSteps(artifact: Artifact): Steps {
  const amount = 200_000n * USD;
  const call = (to: Address, data: Hex): Call => ({ from: people.employer, to, data });
  return {
    deploy: { from: people.employer, data: encodeDeployData({ ...artifact, args: [CUSDC] }) },
    mint: call(USDC, encodeFunctionData({ abi: tokenAbi, functionName: 'mint', args: [people.employer, amount] })),
    approve: call(USDC, encodeFunctionData({ abi: tokenAbi, functionName: 'approve', args: [CUSDC, amount] })),
    wrap: call(CUSDC, encodeFunctionData({ abi: tokenAbi, functionName: 'wrap', args: [people.employer, amount] })),
    setOperator: call(
      CUSDC,
      encodeFunctionData({ abi: tokenAbi, functionName: 'setOperator', args: [vault, 2 ** 48 - 1] }),
    ),
  };
}

const vaultCall = (artifact: Artifact, from: Address, functionName: string, args: unknown[]): Call => ({
  from,
  to: vault,
  data: encodeFunctionData({ abi: artifact.abi, functionName, args }),
});
const payrollCall = (artifact: Artifact, employees: Address[], amounts: readonly Hex[], inputProof: Hex) =>
  vaultCall(artifact, people.employer, 'runPayroll', [employees, amounts, inputProof]);

/** Looks for the story's numbers in calldata and event data. */
export function scanPublicWords(words: Hex[]) {
  const timesFound = (amounts: bigint[]) =>
    amounts.filter((amount) => words.some((word) => word.includes(amount.toString(16)))).length;
  return {
    bytesScanned: words.reduce((sum, word) => sum + size(word), 0),
    amountsFound: timesFound([SALARY]),
    // Thresholds are public by design. Finding them shows the scan can see a clear number.
    thresholdsFound: timesFound(THRESHOLDS),
  };
}

/** One payroll run and one income proof per threshold, plus the access list for every handle they create. */
async function runStory(artifact: Artifact, encrypted: Encrypted, blockNumber: bigint) {
  const steps = setupSteps(artifact);
  steps.runPayroll = payrollCall(artifact, [people.employee], encrypted.amounts, encrypted.inputProof);
  THRESHOLDS.forEach((threshold, i) => {
    steps[`verifyIncomeAtLeast${i + 1}`] = vaultCall(artifact, people.employee, 'verifyIncomeAtLeast', [
      people.employer,
      threshold,
      1,
      people.verifier,
    ]);
  });
  const transactions = Object.keys(steps);
  steps.payslip = vaultCall(artifact, people.outsider, 'payslipOf', [people.employer, people.employee, 0n]);

  const readHandles = (calls: Record<string, SimulatedCall>) => ({
    payslip: decodeFunctionResult({
      abi: artifact.abi,
      functionName: 'payslipOf',
      data: calls.payslip.returnData,
    }) as { amount: Hex; cumulative: Hex },
    results: THRESHOLDS.map((_, i) => {
      const data = calls[`verifyIncomeAtLeast${i + 1}`].returnData;
      return (
        decodeFunctionResult({ abi: artifact.abi, functionName: 'verifyIncomeAtLeast', data }) as [bigint, Hex]
      )[1];
    }),
  });

  // Handles are only known after a run, so a second identical run on the same block reads their access list.
  const firstRun = readHandles(requireSuccess(await simulate(steps, blockNumber)));
  const handles = [firstRun.payslip.amount, firstRun.payslip.cumulative, ...firstRun.results];
  const roles = Object.entries(people);
  for (const handle of handles) {
    for (const [role, account] of roles) {
      steps[`acl:${handle}:${role}`] = {
        from: people.outsider,
        to: zamaBscTestnet.aclContractAddress,
        data: encodeFunctionData({ abi: aclAbi, functionName: 'persistAllowed', args: [handle, account] }),
      };
    }
  }
  const calls = requireSuccess(await simulate(steps, blockNumber));
  const { payslip, results } = readHandles(calls);
  if (payslip.amount !== firstRun.payslip.amount || results.at(-1) !== firstRun.results.at(-1)) {
    throw new Error('handles changed between two runs on the same block');
  }
  const access = (handle: Hex) =>
    Object.fromEntries(
      roles.map(([role]) => [role, BigInt(calls[`acl:${handle}:${role}`].returnData) === 1n]),
    ) as Access;

  // Everything an explorer could show about payroll and proofs: calldata, event topics and event data.
  // Setup is excluded because wrapping public tokens shows the wrapped total by design.
  const publicWords = transactions
    .filter((name) => name === 'runPayroll' || name.startsWith('verifyIncomeAtLeast'))
    .flatMap((name) => [steps[name].data, ...calls[name].logs.flatMap((log) => [log.data, ...log.topics])]);

  return {
    gas: Object.fromEntries(transactions.map((name) => [name, Number(calls[name].gasUsed)])),
    payslip: {
      amountHandle: payslip.amount,
      amountAccess: access(payslip.amount),
      cumulativeHandle: payslip.cumulative,
      cumulativeAccess: access(payslip.cumulative),
    },
    proofs: THRESHOLDS.map((threshold, i) => ({
      threshold: threshold.toString(),
      resultHandle: results[i],
      resultAccess: access(results[i]),
    })),
    publicData: scanPublicWords(publicWords),
  };
}

async function publicDecryption(sdk: ZamaSDK, latest: bigint) {
  const event = parseAbiItem('event AllowedForDecryption(address indexed caller, bytes32[] handlesList)');
  const windows = await Promise.all(
    [4n, 3n, 2n, 1n].map((n) =>
      publicClient.getLogs({
        address: zamaBscTestnet.aclContractAddress,
        event,
        fromBlock: latest - n * 5_000n + 1n,
        toBlock: latest - (n - 1n) * 5_000n,
      }),
    ),
  );
  const handle = windows.flat().at(-1)?.args.handlesList?.[0];
  if (!handle) throw new Error('no publicly decryptable handle in the last 20,000 blocks to test with');
  const { clearValues, decryptionProof } = await sdk.decryption.decryptPublicValues([handle]);
  return { handle, value: String(clearValues[handle]), signatureBytes: size(decryptionProof) };
}

async function forgedInputError(artifact: Artifact, encrypted: Encrypted, blockNumber: bigint) {
  // Proof layout: handle count, signature count, 32 bytes per handle, then the coprocessor signatures.
  const { inputProof, amounts } = encrypted;
  const inFirstSignature = 2 + 2 * (2 + 32 * amounts.length + 10);
  const flipped = inputProof[inFirstSignature] === '0' ? '1' : '0';
  const forged = `${inputProof.slice(0, inFirstSignature)}${flipped}${inputProof.slice(inFirstSignature + 1)}` as Hex;
  const { runPayroll } = await simulate(
    { ...setupSteps(artifact), runPayroll: payrollCall(artifact, [people.employee], [amounts[0]], forged) },
    blockNumber,
  );
  if (runPayroll.status === '0x1') throw new Error('a tampered input proof was accepted');
  return decodeErrorResult({ abi: signatureErrors, data: runPayroll.error?.data ?? '0x' }).errorName;
}

/** Throws on the first thing that does not hold. */
export async function collectLiveEvidence(artifact: Artifact) {
  const chainId = await publicClient.getChainId();
  if (chainId !== 97) throw new Error(`expected chain 97, got ${chainId}`);
  const latest = await publicClient.getBlockNumber();
  const pinned = latest - 3n; // a few blocks back, so every node behind a load balancer has it

  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaBscTestnet],
      publicClient,
      walletClient: createWalletClient({ account: employer, chain: bscTestnet, transport: http(RPC_URL) }),
      storage: new MemoryStorage(),
      relayers: { [zamaBscTestnet.id]: node() },
      telemetry: 'off',
    }),
  );
  const encrypt = async (values: bigint[]) => {
    const started = Date.now();
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: values.map((value) => ({ type: 'euint64', value })),
      contractAddress: vault,
      userAddress: people.employer,
    });
    return { amounts: encryptedValues, inputProof, milliseconds: Date.now() - started };
  };
  const readHcu = (functionName: 'isAllowlistActivated' | 'getMaxHCUPerTx' | 'getMaxHCUDepthPerTx') =>
    publicClient.readContract({ address: HCU_LIMIT, abi: hcuAbi, functionName });

  try {
    const [executorLogs, allowlist, hcuPerTx, hcuDepth, kms, gasPrice, encrypted, encryptedBatch] = await Promise.all([
      publicClient.getLogs({ address: EXECUTOR, fromBlock: latest - 2_000n, toBlock: latest }),
      readHcu('isAllowlistActivated'),
      readHcu('getMaxHCUPerTx'),
      readHcu('getMaxHCUDepthPerTx'),
      publicDecryption(sdk, latest),
      publicClient.getGasPrice(),
      encrypt([SALARY]),
      encrypt(Array.from({ length: FULL_BATCH }, (_, i) => SALARY + BigInt(i))),
    ]);
    if (executorLogs.length === 0) throw new Error('no FHE operations in the last 2,000 blocks');
    if (allowlist) throw new Error('the computation allowlist is active, so a new dapp needs approval from Zama');

    const [story, batch, forgedError] = await Promise.all([
      runStory(artifact, encrypted, pinned),
      simulate(
        {
          ...setupSteps(artifact),
          runPayroll: payrollCall(
            artifact,
            encryptedBatch.amounts.map(() => throwaway().address),
            encryptedBatch.amounts,
            encryptedBatch.inputProof,
          ),
        },
        pinned,
      ).then(requireSuccess),
      forgedInputError(artifact, encrypted, pinned),
    ]);

    return {
      method: 'eth_simulateV1 on live BSC Testnet state with relayer-signed inputs. Nothing was broadcast.',
      chainId,
      block: Number(pinned),
      gasPriceWei: gasPrice.toString(),
      token: CUSDC,
      acl: zamaBscTestnet.aclContractAddress,
      coprocessorEventsIn2000Blocks: executorLogs.length,
      hcuLimits: { perTransaction: hcuPerTx, depthPerTransaction: hcuDepth },
      encryption: { milliseconds: encrypted.milliseconds, inputProofBytes: size(encrypted.inputProof) },
      kmsPublicDecryption: kms,
      forgedInputRejectedWith: forgedError,
      fullBatch: { employees: FULL_BATCH, gas: Number(batch.runPayroll.gasUsed) },
      people: { ...people, vault },
      ...story,
    };
  } finally {
    sdk.terminate();
  }
}
