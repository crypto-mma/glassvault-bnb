import { network } from 'hardhat';
import { type Address, type Hex, parseAbi } from 'viem';

import { USD } from './scenario.js';

export { USD };
const OPERATOR_FOREVER = 2 ** 48 - 1;

/** Deploys the vault and a real ERC-7984 token on a fresh local chain. */
export async function deployGlassVault() {
  const { fhevm, viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [employer, alice, bob, verifier, outsider, otherEmployer] = await viem.getWalletClients();
  const token = await viem.deployContract('TestConfidentialUSD');
  const vault = await viem.deployContract('GlassVault', [token.address]);

  type Wallet = typeof employer;

  async function fund(who: Wallet, amount: bigint) {
    const { externalEuint64, inputProof } = await fhevm.helpers.encryptUint64({
      value: amount,
      contractAddress: token.address,
      userAddress: who.account.address,
    });
    await token.write.mint([who.account.address, externalEuint64, inputProof], { account: who.account });
    await token.write.setOperator([vault.address, OPERATOR_FOREVER], { account: who.account });
  }

  async function encryptAmounts(amounts: bigint[], userAddress: Address, contractAddress: Address = vault.address) {
    return fhevm.client.encryptValues({
      values: amounts.map((value) => ({ type: 'uint64' as const, value })),
      contractAddress,
      userAddress,
    });
  }

  async function pay(from: Wallet, payments: [Wallet, bigint][]): Promise<Hex> {
    const { encryptedValues, inputProof } = await encryptAmounts(
      payments.map(([, amount]) => amount),
      from.account.address,
    );
    return vault.write.runPayroll(
      [payments.map(([to]) => to.account.address), [...encryptedValues] as Hex[], inputProof],
      { account: from.account },
    );
  }

  async function prove(employee: Wallet, from: Wallet, threshold: bigint, payslips: number, to: Wallet = verifier) {
    const before = await publicClient.getBlockNumber();
    const hash = await vault.write.verifyIncomeAtLeast(
      [from.account.address, threshold, payslips, to.account.address],
      { account: employee.account },
    );
    const [event] = await vault.getEvents.IncomeProofIssued({}, { fromBlock: before + 1n });
    if (event.args.proofId === undefined) throw new Error('IncomeProofIssued has no proofId');
    const proof = await vault.read.incomeProof([event.args.proofId]);
    return { hash, proof };
  }

  const payslip = (from: Wallet, employee: Wallet, index: bigint) =>
    vault.read.payslipOf([from.account.address, employee.account.address, index]);

  const decryptAmount = (handle: Hex, who: Wallet, contractAddress: Address = vault.address) =>
    fhevm.helpers.decryptUint64({ euint64: handle, contractAddress, userAddress: who.account.address });

  const decryptBit = (handle: Hex, who: Wallet) =>
    fhevm.helpers.decryptBool({ ebool: handle, contractAddress: vault.address, userAddress: who.account.address });

  /** Reads the on-chain access list that Zama's key service consults before it decrypts anything. */
  async function aclAllows(handle: Hex, who: Wallet) {
    const { ACLAddress } = await fhevm.getCoprocessorConfig(vault.address);
    return publicClient.readContract({
      address: ACLAddress,
      abi: parseAbi(['function persistAllowed(bytes32 handle, address account) view returns (bool)']),
      functionName: 'persistAllowed',
      args: [handle, who.account.address],
    });
  }

  const balanceOf = async (who: Wallet) =>
    decryptAmount(await token.read.confidentialBalanceOf([who.account.address]), who, token.address);

  return {
    fhevm,
    viem,
    publicClient,
    token,
    vault,
    employer,
    alice,
    bob,
    verifier,
    outsider,
    otherEmployer,
    fund,
    encryptAmounts,
    pay,
    prove,
    payslip,
    decryptAmount,
    decryptBit,
    aclAllows,
    balanceOf,
  };
}
