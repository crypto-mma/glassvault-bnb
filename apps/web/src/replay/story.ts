import results from '../../../../bench/results.json';
import { amount } from '../format';

const { payslip, proofs, transactions } = results.bscTestnet;

/** One real payslip on BSC Testnet and two claims about it, with the values each party decrypted there. */
export const people = results.bscTestnet.people;
export const salary = { units: payslip.employeeDecrypts, handle: payslip.amountHandle };

const proofTransactions = [transactions.verifyIncomeAtLeast1, transactions.verifyIncomeAtLeast2];
export const claims = proofs.map((proof, i) => ({
  threshold: amount(proof.threshold),
  holds: proof.verifierDecrypts,
  handle: proof.resultHandle,
  outsiderCanRead: proof.resultAccess.outsider,
  transaction: proofTransactions[i].hash,
}));

export type Claim = (typeof claims)[number];
export type ClaimProps = { claim: Claim; onFlip: () => void };

export const flipLabel = ({ holds }: Claim) => {
  const other = claims.find((claim) => claim.holds !== holds);
  return `${holds ? 'Try a false claim' : 'Back to the true claim'}: ≥ ${other?.threshold ?? ''}`;
};

/** A handle split into three lines of 22 characters. */
export const handleLines = (handle: string) => handle.match(/.{22}/g)?.join('\n') ?? handle;
