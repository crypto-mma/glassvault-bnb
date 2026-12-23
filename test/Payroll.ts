import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { zeroAddress } from 'viem';

import { deployGlassVault, USD } from '../support/fixture.js';

void describe('Encrypted payroll', function () {
  void it('moves real confidential tokens and gives each employee a payslip they can read', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100_000n * USD);

    await f.pay(f.employer, [
      [f.alice, 5_000n * USD],
      [f.bob, 7_250n * USD],
    ]);

    assert.equal(await f.balanceOf(f.alice), 5_000n * USD);
    assert.equal(await f.balanceOf(f.bob), 7_250n * USD);
    assert.equal(await f.balanceOf(f.employer), 87_750n * USD);
    const alicePayslip = await f.payslip(f.employer, f.alice, 0n);
    const bobPayslip = await f.payslip(f.employer, f.bob, 0n);
    assert.equal(await f.decryptAmount(alicePayslip.amount, f.alice), 5_000n * USD);
    assert.equal(await f.decryptAmount(bobPayslip.amount, f.bob), 7_250n * USD);
    assert.equal(await f.decryptAmount(alicePayslip.amount, f.employer), 5_000n * USD);
  });

  void it('keeps a running total per employee across payroll runs', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100_000n * USD);

    for (const salary of [5_000n, 5_100n, 5_200n]) await f.pay(f.employer, [[f.alice, salary * USD]]);

    assert.equal(await f.vault.read.payslipCountOf([f.employer.account.address, f.alice.account.address]), 3n);
    const latest = await f.payslip(f.employer, f.alice, 2n);
    assert.equal(await f.decryptAmount(latest.amount, f.alice), 5_200n * USD);
    assert.equal(await f.decryptAmount(latest.cumulative, f.alice), 15_300n * USD);
  });

  void it('records what was actually paid when the employer cannot cover the payroll', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);

    await f.pay(f.employer, [[f.alice, 9_000n * USD]]);

    const payslip = await f.payslip(f.employer, f.alice, 0n);
    assert.equal(await f.decryptAmount(payslip.amount, f.alice), 0n);
    assert.equal(await f.balanceOf(f.employer), 100n * USD);
  });

  void it('rejects self-payment, empty runs and mismatched lengths', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);
    const { encryptedValues, inputProof } = await f.encryptAmounts([1n], f.employer.account.address);
    const amounts = [...encryptedValues];
    const run = (employees: `0x${string}`[], values: `0x${string}`[]) =>
      f.vault.write.runPayroll([employees, values, inputProof], { account: f.employer.account });

    await f.viem.assertions.revertWithCustomError(run([f.employer.account.address], amounts), f.vault, 'SelfPayment');
    await f.viem.assertions.revertWithCustomError(run([], []), f.vault, 'EmptyPayroll');
    await f.viem.assertions.revertWithCustomError(
      run([f.alice.account.address, f.bob.account.address], amounts),
      f.vault,
      'LengthMismatch',
    );
  });

  void it('rejects the zero address anywhere in a run and pays nobody', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);
    const { encryptedValues, inputProof } = await f.encryptAmounts([1n * USD, 1n * USD], f.employer.account.address);

    await f.viem.assertions.revertWithCustomError(
      f.vault.write.runPayroll([[f.alice.account.address, zeroAddress], [...encryptedValues], inputProof], {
        account: f.employer.account,
      }),
      f.vault,
      'InvalidAddress',
    );
    assert.equal(await f.vault.read.payslipCountOf([f.employer.account.address, f.alice.account.address]), 0n);
  });

  void it('rejects a payroll from an employer who has not made the vault an operator', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);
    await f.token.write.setOperator([f.vault.address, 0], { account: f.employer.account });

    await f.viem.assertions.revertWithCustomError(
      f.pay(f.employer, [[f.alice, 1n * USD]]),
      f.token,
      'ERC7984UnauthorizedSpender',
    );
    assert.equal(await f.vault.read.payslipCountOf([f.employer.account.address, f.alice.account.address]), 0n);
  });

  void it('rejects encrypted amounts replayed by another employer', async function () {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100n * USD);
    await f.fund(f.otherEmployer, 100n * USD);
    const { encryptedValues, inputProof } = await f.encryptAmounts([1n * USD], f.employer.account.address);
    const args = [[f.alice.account.address], [...encryptedValues], inputProof] as const;

    await assert.rejects(
      f.vault.write.runPayroll([[...args[0]], [...args[1]], args[2]], { account: f.otherEmployer.account }),
      /InvalidSigner/,
    );
    // The same input is valid for the employer who encrypted it, so the rejection is about the sender.
    await f.vault.write.runPayroll([[...args[0]], [...args[1]], args[2]], { account: f.employer.account });
  });

  void it('fits a five-person payroll inside the BSC Testnet HCU limits', async function (t) {
    const f = await deployGlassVault();
    await f.fund(f.employer, 100_000n * USD);
    const team = (await f.viem.getWalletClients()).slice(6, 11);
    const payments = team.map((member) => [member, 1_000n * USD] as [typeof member, bigint]);
    await f.pay(f.employer, payments);

    // The second run is the costly one: it also adds to an existing running total.
    const { globalHCU, maxHCUDepth } = await f.fhevm.computeTransactionHCU(await f.pay(f.employer, payments));

    t.diagnostic(`5 employees: ${globalHCU} HCU total, ${maxHCUDepth} HCU depth`);
    assert.ok(globalHCU <= 20_000_000);
    assert.ok(maxHCUDepth <= 5_000_000);
  });
});
