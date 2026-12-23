import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type Hex, pad, toHex } from 'viem';

import { deployGlassVault, USD } from '../support/fixture.js';

const SALARY = 4_815n * USD + 162_342n;
const RAISE = 5_291n * USD + 731_867n;

async function withPaidAlice() {
  const f = await deployGlassVault();
  await f.fund(f.employer, 100_000n * USD);
  await f.pay(f.employer, [[f.alice, SALARY]]);
  await f.pay(f.employer, [[f.alice, RAISE]]);
  const payslips = [await f.payslip(f.employer, f.alice, 0n), await f.payslip(f.employer, f.alice, 1n)];
  return { ...f, payslips };
}

void describe('Confidentiality', function () {
  void it('leaks no amount to an outsider who tries every handle', async function (t) {
    const f = await withPaidAlice();
    const { proof } = await f.prove(f.alice, f.employer, 10_000n * USD, 2);
    const balance = await f.token.read.confidentialBalanceOf([f.alice.account.address]);
    const vaultHandles = f.payslips.flatMap((p) => [p.amount, p.cumulative]);

    const attempts = [
      ...vaultHandles.map((handle) => () => f.decryptAmount(handle, f.outsider)),
      () => f.decryptAmount(balance, f.outsider, f.token.address),
      () => f.decryptBit(proof.result, f.outsider),
    ];
    let leaks = 0;
    for (const attempt of attempts) {
      await assert.rejects(
        async () => {
          await attempt();
          leaks += 1;
        },
        { name: 'AclUserDecryptionError', message: /is not authorized to decrypt handle/ },
      );
    }
    t.diagnostic(`outsider decryption attempts: ${attempts.length}, amounts leaked: ${leaks}`);
    assert.equal(leaks, 0);
    for (const handle of [...vaultHandles, balance, proof.result]) {
      assert.equal(await f.aclAllows(handle, f.outsider), false);
      assert.equal(await f.aclAllows(handle, f.alice), true);
    }

    // The same handles open for Alice, so the rejections above are about who asked.
    assert.equal(await f.decryptAmount(f.payslips[0].amount, f.alice), SALARY);
    assert.equal(await f.decryptAmount(f.payslips[1].cumulative, f.alice), SALARY + RAISE);
  });

  void it('does not let an outsider publicly decrypt payroll handles', async function () {
    const f = await withPaidAlice();
    const { proof } = await f.prove(f.alice, f.employer, 1n * USD, 2);
    await assert.rejects(
      f.fhevm.helpers.decryptPublicUint64({ euint64: f.payslips[0].amount }),
      /not allowed|not authorized/i,
    );
    await assert.rejects(f.fhevm.helpers.decryptPublicBool({ ebool: proof.result }), /not allowed|not authorized/i);
  });

  void it('gives the verifier the one bit and nothing else', async function () {
    const f = await withPaidAlice();
    const { proof } = await f.prove(f.alice, f.employer, 10_000n * USD, 2);

    assert.equal(await f.decryptBit(proof.result, f.verifier), true);
    for (const handle of f.payslips.flatMap((p) => [p.amount, p.cumulative])) {
      await assert.rejects(f.decryptAmount(handle, f.verifier), { name: 'AclUserDecryptionError' });
    }
  });

  void it('does not let one employee read a colleague', async function () {
    const f = await withPaidAlice();
    await f.pay(f.employer, [[f.bob, 1_000n * USD]]);
    await assert.rejects(f.decryptAmount(f.payslips[0].amount, f.bob), { name: 'AclUserDecryptionError' });
  });

  void it('puts no clear amount in vault events, token events or stored payslips', async function () {
    const f = await withPaidAlice();
    await f.prove(f.alice, f.employer, 10_000n * USD, 2);
    const secrets = [SALARY, RAISE, SALARY + RAISE].map((amount) => toHex(amount).slice(2));

    const logs = await f.publicClient.getLogs({ address: [f.vault.address, f.token.address], fromBlock: 0n });
    const publicData = logs.flatMap((log) => [log.data, ...log.topics] as Hex[]);
    publicData.push(...f.payslips.flatMap((p) => [p.amount, p.cumulative, pad(toHex(p.paidAt))]));

    assert.ok(logs.length >= 5);
    for (const word of publicData) for (const secret of secrets) assert.ok(!word.includes(secret));
  });
});
