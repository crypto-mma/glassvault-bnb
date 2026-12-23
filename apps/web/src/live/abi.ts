import { parseAbi } from 'viem';

/** Checked against the compiled contract by scripts/check-results.ts. */
export const vaultAbi = parseAbi([
  'struct Payslip { bytes32 amount; bytes32 cumulative; uint64 paidAt; }',
  'struct IncomeProof { address employee; uint64 threshold; address employer; uint64 provenAt; address verifier; uint32 payslipCount; uint64 windowStart; bytes32 result; }',
  'event IncomeProofIssued(uint256 indexed proofId, address indexed employee, address indexed verifier, address employer, uint64 threshold, uint32 payslipCount)',
  'error InvalidAddress()',
  'error SelfPayment()',
  'error InvalidThreshold()',
  'error InvalidPayslipCount(uint256 requested, uint256 available)',
  'error UnknownProof(uint256 proofId)',
  'function token() view returns (address)',
  'function runPayroll(address[] employees, bytes32[] amounts, bytes inputProof)',
  'function verifyIncomeAtLeast(address employer, uint64 threshold, uint32 payslipCount, address verifier) returns (uint256 proofId, bytes32 result)',
  'function payslipCountOf(address employer, address employee) view returns (uint256)',
  'function payslipOf(address employer, address employee, uint256 index) view returns (Payslip)',
  'function incomeProof(uint256 proofId) view returns (IncomeProof)',
]);

export const tokenAbi = parseAbi([
  'function confidentialBalanceOf(address account) view returns (bytes32)',
  'function isOperator(address holder, address spender) view returns (bool)',
  'function setOperator(address operator, uint48 until)',
  'function underlying() view returns (address)',
  'function wrap(address to, uint256 amount) returns (bytes32)',
]);

export const testDollarAbi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

export const aclAbi = parseAbi(['function persistAllowed(bytes32 handle, address account) view returns (bool)']);
