import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { deployGlassVault, USD } from '../support/fixture.js';

async function withThreePayslips() {
  const f = await deployGlassVault();
  await f.fund(f.employer, 100_000n * USD);
  for (const salary of [9_000n, 3_000n, 3_100n]) await f.pay(f.employer, [[f.alice, salary * USD]]);
  return f;
}

void describe('One-bit income proof', function () {
  void it('returns true when real pay is above the threshold', async function () {
    const f = await withThreePayslips();
    const { proof } = await f.prove(f.alice, f.employer, 15_000n * USD, 3);
    assert.equal(await f.decryptBit(proof.result, f.verifier), true);
  });

  void it('returns false when real pay is below the threshold', async function () {
    const f = await withThreePayslips();
    const { proof } = await f.prove(f.alice, f.employer, 20_000n * USD, 3);
    assert.equal(await f.decryptBit(proof.result, f.verifier), false);
  });

  void it('is exact at the boundary', async function () {
    const f = await withThreePayslips();
    const equal = await f.prove(f.alice, f.employer, 15_100n * USD, 3);
    const oneMore = await f.prove(f.alice, f.employer, 15_100n * USD + 1n, 3);
    assert.equal(await f.decryptBit(equal.proof.result, f.verifier), true);
    assert.equal(await f.decryptBit(oneMore.proof.result, f.verifier), false);
  });

  void it('counts only the requested recent payslips', async function () {
    const f = await withThreePayslips();
    // The last two total 6,100. The older 9,000 payslip must not help.
    const enough = await f.prove(f.alice, f.employer, 6_100n * USD, 2);
    const inflated = await f.prove(f.alice, f.employer, 6_101n * USD, 2);
    assert.equal(await f.decryptBit(enough.proof.result, f.verifier), true);
    assert.equal(await f.decryptBit(inflated.proof.result, f.verifier), false);
    assert.equal(enough.proof.windowStart, (await f.payslip(f.employer, f.alice, 1n)).paidAt);
  });

  void it('returns false for income the employer promised but never funded', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);
    await f.pay(f.employer, [[f.alice, 9_000n * USD]]);

    const { proof } = await f.prove(f.alice, f.employer, 1n, 1);

    assert.equal(await f.decryptBit(proof.result, f.verifier), false);
  });

  void it('does not count pay from a different employer', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100_000n * USD);
    await f.fund(f.otherEmployer, 100_000n * USD);
    await f.pay(f.employer, [[f.alice, 1_000n * USD]]);
    await f.pay(f.otherEmployer, [[f.alice, 50_000n * USD]]);

    const { proof } = await f.prove(f.alice, f.employer, 1_001n * USD, 1);

    assert.equal(await f.decryptBit(proof.result, f.verifier), false);
  });

  void it('cannot be requested by anyone but the employee', async function () {
    const f = await withThreePayslips();
    for (const prober of [f.verifier, f.outsider, f.employer]) {
      await f.viem.assertions.revertWithCustomErrorWithArgs(
        f.vault.write.verifyIncomeAtLeast([f.employer.account.address, 1n, 1, prober.account.address], {
          account: prober.account,
        }),
        f.vault,
        'InvalidPayslipCount',
        [1n, 0n],
      );
    }
  });

  void it('rejects a zero threshold, an empty window and more payslips than exist', async function () {
    const f = await withThreePayslips();
    const ask = (threshold: bigint, count: number) =>
      f.vault.write.verifyIncomeAtLeast([f.employer.account.address, threshold, count, f.verifier.account.address], {
        account: f.alice.account,
      });
    await f.viem.assertions.revertWithCustomError(ask(0n, 1), f.vault, 'InvalidThreshold');
    await f.viem.assertions.revertWithCustomErrorWithArgs(ask(1n, 0), f.vault, 'InvalidPayslipCount', [0n, 3n]);
    await f.viem.assertions.revertWithCustomErrorWithArgs(ask(1n, 4), f.vault, 'InvalidPayslipCount', [4n, 3n]);
  });
});
