/**
 * Checks the deployed vault and Zama Protocol on BSC Testnet, and prints what held. See support/live.ts for what is
 * simulated and support/deployment.ts for what is read from the deployed contract.
 */
import { readFile } from 'node:fs/promises';

import { formatEther } from 'viem';

import { checkDeployment } from '../support/deployment.js';
import { type Artifact, collectLiveEvidence } from '../support/live.js';

const artifact = JSON.parse(
  await readFile(new URL('../artifacts/contracts/GlassVault.sol/GlassVault.json', import.meta.url), 'utf8'),
) as Artifact;

try {
  const [live, deployment] = await Promise.all([collectLiveEvidence(artifact), checkDeployment(artifact)]);
  const total = Object.values(live.gas).reduce((sum, gas) => sum + gas, 0);
  const passed = [
    `vault ${deployment.vault}: ${deployment.runtimeBytesMatched} bytes of code match this repository`,
    `access: ${deployment.accessReadsMatched} on-chain permissions match bench/results.json`,
    `outsider: Zama's relayer refused the salary with ${deployment.relayerRefusesOutsiderWith}`,
    `chain ${live.chainId}, block ${live.block}`,
    `coprocessor: ${live.coprocessorEventsIn2000Blocks} FHE operation events in 2,000 blocks`,
    `HCU limits: open to any contract, ${live.hcuLimits.perTransaction} per tx, ${live.hcuLimits.depthPerTransaction} depth`,
    `relayer encryption: ${live.encryption.inputProofBytes}-byte signed input proof in ${live.encryption.milliseconds} ms`,
    `KMS public decryption: ${live.kmsPublicDecryption.handle} = ${live.kmsPublicDecryption.value}`,
    `forged input: runPayroll reverted with ${live.forgedInputRejectedWith}`,
    `${live.fullBatch.employees}-person payroll: ${live.fullBatch.gas} gas`,
    `simulated story: ${Object.keys(live.gas).length} transactions, ${total} gas = ${formatEther(BigInt(total) * BigInt(live.gasPriceWei))} tBNB`,
    `simulated public data: ${live.publicData.amountsFound} amounts and ${live.publicData.thresholdsFound} thresholds found in ${live.publicData.bytesScanned} bytes`,
    `simulated outsider: ${[live.payslip.amountAccess, live.payslip.cumulativeAccess].filter((access) => access.outsider).length} payslip handles readable`,
  ];
  for (const line of passed) console.log(`PASS  ${line}`);
  for (const [step, gas] of Object.entries(live.gas)) console.log(`      ${step}: ${gas} gas`);
} catch (error) {
  console.error('FAIL ', error);
  process.exit(1);
}
// The client SDK keeps worker handles open after terminate(), which would hang the process.
process.exit(0);
