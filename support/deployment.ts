/** Checks the deployed vault against bench/results.json on chain 97. Sends no transaction and needs no key. */
import assert from 'node:assert/strict';

import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { type Address, type Hex, createWalletClient, http, size, toFunctionSelector } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import results from '../bench/results.json' with { type: 'json' };
import { type Artifact, RPC_URL, aclAbi, publicClient } from './live.js';

type Compiled = Artifact & {
  deployedBytecode: Hex;
  immutableReferences: Record<string, { start: number; length: number }[]>;
};

const { people, payslip, proofs, token, ...deployed } = results.bscTestnet;
const vault = deployed.vault as Address;

/** The token address is written into the runtime code at deployment, so those bytes are zero in the artifact. */
function withoutImmutables(code: Hex, { immutableReferences }: Compiled) {
  const bytes = Buffer.from(code.slice(2), 'hex');
  for (const { start, length } of Object.values(immutableReferences).flat()) bytes.fill(0, start, start + length);
  return bytes.toString('hex');
}

/**
 * Asks Zama's relayer for the salary as a stranger.
 *
 * The client SDK reads the access contract first and stops there, which shows nothing about the server. So this
 * answers that one read with "allowed", for this one address, and records what the relayer says to the request.
 */
async function relayerRefusal(handle: Hex) {
  const outsider = privateKeyToAccount(generatePrivateKey());
  const accessRead = toFunctionSelector(aclAbi[0]).slice(2);
  const realFetch = globalThis.fetch;
  let skippedReads = 0;
  let refusedWith: string | undefined;

  globalThis.fetch = async (input, init) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    if (body.includes(accessRead) && body.toLowerCase().includes(outsider.address.slice(2).toLowerCase())) {
      skippedReads += 1;
      const allowed = ({ id }: { id: number }) => ({ jsonrpc: '2.0', id, result: `0x${'1'.padStart(64, '0')}` });
      const request = JSON.parse(body) as { id: number } | { id: number }[];
      return Response.json(Array.isArray(request) ? request.map(allowed) : allowed(request));
    }
    const response = await realFetch(input, init);
    if (response.url.startsWith(zamaBscTestnet.relayerUrl) && response.status >= 400) {
      const { error } = (await response.clone().json()) as { error?: { label?: string } };
      refusedWith = error?.label;
    }
    return response;
  };

  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaBscTestnet],
      publicClient,
      walletClient: createWalletClient({ account: outsider, chain: bscTestnet, transport: http(RPC_URL) }),
      storage: new MemoryStorage(),
      relayers: { [zamaBscTestnet.id]: node() },
      telemetry: 'off',
    }),
  );
  try {
    await sdk.permits.grantPermit([vault]);
    await assert.rejects(
      sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: vault }]),
      'a stranger decrypted the salary',
    );
  } finally {
    globalThis.fetch = realFetch;
    sdk.terminate();
  }
  assert.ok(skippedReads > 0, 'the access read was not intercepted, so the relayer was never asked');
  assert.equal(refusedWith, 'not_allowed_on_host_acl', 'the relayer did not refuse for lack of access');
  return refusedWith;
}

/** Throws on the first thing that does not hold. */
export async function checkDeployment(artifact: Artifact) {
  const compiled = artifact as Compiled;
  const read = (functionName: string, args: unknown[] = []) =>
    publicClient.readContract({ address: vault, abi: artifact.abi, functionName, args });

  const code = await publicClient.getCode({ address: vault });
  assert.ok(code, `no contract at ${vault}`);
  assert.equal(withoutImmutables(code, compiled), withoutImmutables(compiled.deployedBytecode, compiled));
  assert.equal(await read('token'), token);

  const { amount, cumulative } = (await read('payslipOf', [people.employer, people.employee, 0n])) as {
    amount: Hex;
    cumulative: Hex;
  };
  assert.deepEqual([amount, cumulative], [payslip.amountHandle, payslip.cumulativeHandle]);
  const access: [string, Record<string, boolean>][] = [
    [amount, payslip.amountAccess],
    [cumulative, payslip.cumulativeAccess],
  ];
  for (const [i, { threshold, resultHandle, resultAccess }] of proofs.entries()) {
    assert.partialDeepStrictEqual(await read('incomeProof', [BigInt(i)]), {
      employee: people.employee,
      employer: people.employer,
      verifier: people.verifier,
      threshold: BigInt(threshold),
      result: resultHandle,
    });
    access.push([resultHandle, resultAccess]);
  }

  const reads = access.flatMap(([handle, expected]) =>
    Object.entries(people).map(async ([role, account]) => {
      const allowed = await publicClient.readContract({
        address: zamaBscTestnet.aclContractAddress,
        abi: aclAbi,
        functionName: 'persistAllowed',
        args: [handle as Hex, account as Address],
      });
      assert.equal(allowed, expected[role], `${role} access to ${handle}`);
    }),
  );
  await Promise.all(reads);

  return {
    vault,
    runtimeBytesMatched: size(code),
    accessReadsMatched: reads.length,
    relayerRefusesOutsiderWith: await relayerRefusal(amount),
  };
}
