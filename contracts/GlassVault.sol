// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title GlassVault
/// @notice Confidential payroll on BNB Smart Chain, plus income proofs that reveal exactly one bit.
/// @dev The vault never holds funds. An employer makes it an ERC-7984 operator, and each payroll run moves
/// tokens straight from employer to employee. A payslip records the amount the token reports as moved, not the
/// amount the employer asked for, so an underfunded payroll cannot manufacture income.
contract GlassVault is ZamaBscConfig, ReentrancyGuard {
    struct Payslip {
        euint64 amount;
        /// Running total of this employer's payments to this employee, including this payslip.
        euint64 cumulative;
        uint64 paidAt;
    }

    struct IncomeProof {
        address employee;
        uint64 threshold;
        address employer;
        uint64 provenAt;
        address verifier;
        uint32 payslipCount;
        /// paidAt of the oldest payslip counted, so a verifier can judge how recent the income is.
        uint64 windowStart;
        ebool result;
    }

    IERC7984 public immutable token;

    mapping(address employer => mapping(address employee => Payslip[])) private _payslips;
    IncomeProof[] private _proofs;

    event PayslipIssued(address indexed employer, address indexed employee, uint256 indexed index);
    event IncomeProofIssued(
        uint256 indexed proofId,
        address indexed employee,
        address indexed verifier,
        address employer,
        uint64 threshold,
        uint32 payslipCount
    );

    error InvalidAddress();
    error LengthMismatch();
    error EmptyPayroll();
    error SelfPayment();
    error InvalidThreshold();
    error InvalidPayslipCount(uint256 requested, uint256 available);
    error UnknownProof(uint256 proofId);

    constructor(IERC7984 token_) {
        require(address(token_) != address(0), InvalidAddress());
        token = token_;
    }

    /// @notice Pays each employee an encrypted amount from the caller's own confidential balance.
    /// @dev The caller must first call `token.setOperator(vault, until)`. All amounts share one input proof.
    /// A payment the caller cannot cover moves an encrypted zero, and the payslip records that zero.
    function runPayroll(
        address[] calldata employees,
        externalEuint64[] calldata amounts,
        bytes calldata inputProof
    ) external nonReentrant {
        require(employees.length != 0, EmptyPayroll());
        require(employees.length == amounts.length, LengthMismatch());

        for (uint256 i = 0; i < employees.length; ++i) {
            address employee = employees[i];
            require(employee != address(0), InvalidAddress());
            require(employee != msg.sender, SelfPayment());

            euint64 requested = FHE.fromExternal(amounts[i], inputProof);
            FHE.allowTransient(requested, address(token));
            euint64 paid = token.confidentialTransferFrom(msg.sender, employee, requested);

            _recordPayslip(msg.sender, employee, paid);
        }
    }

    /// @notice Proves to one verifier whether the caller's last `payslipCount` payslips from `employer` total at
    /// least `threshold`, without revealing any amount.
    /// @dev Only the employee can ask, and only about their own payslips, so a verifier cannot probe thresholds to
    /// binary-search a salary. The employee and the verifier can decrypt the returned bit. Nobody else can.
    /// Encrypted sums wrap modulo 2^64. A wrapped sum is smaller than the real one, so an overflow can only turn a
    /// true claim into false, never a false claim into true.
    function verifyIncomeAtLeast(
        address employer,
        uint64 threshold,
        uint32 payslipCount,
        address verifier
    ) external returns (uint256 proofId, ebool result) {
        require(verifier != address(0), InvalidAddress());
        require(threshold != 0, InvalidThreshold());

        Payslip[] storage history = _payslips[employer][msg.sender];
        uint256 total = history.length;
        require(payslipCount != 0 && payslipCount <= total, InvalidPayslipCount(payslipCount, total));

        euint64 income = history[total - 1].cumulative;
        uint256 first = total - payslipCount;
        if (first != 0) {
            income = FHE.sub(income, history[first - 1].cumulative);
        }

        result = FHE.ge(income, threshold);
        FHE.allowThis(result);
        FHE.allow(result, msg.sender);
        FHE.allow(result, verifier);

        proofId = _proofs.length;
        _proofs.push(
            IncomeProof({
                employee: msg.sender,
                threshold: threshold,
                employer: employer,
                provenAt: uint64(block.timestamp),
                verifier: verifier,
                payslipCount: payslipCount,
                windowStart: history[first].paidAt,
                result: result
            })
        );
        emit IncomeProofIssued(proofId, msg.sender, verifier, employer, threshold, payslipCount);
    }

    function payslipCountOf(address employer, address employee) external view returns (uint256) {
        return _payslips[employer][employee].length;
    }

    /// @notice Returns encrypted handles. Reading a handle gives no access to the amount behind it.
    function payslipOf(address employer, address employee, uint256 index) external view returns (Payslip memory) {
        return _payslips[employer][employee][index];
    }

    function incomeProof(uint256 proofId) external view returns (IncomeProof memory) {
        require(proofId < _proofs.length, UnknownProof(proofId));
        return _proofs[proofId];
    }

    function _recordPayslip(address employer, address employee, euint64 paid) private {
        Payslip[] storage history = _payslips[employer][employee];
        uint256 index = history.length;
        euint64 cumulative = index == 0 ? paid : FHE.add(history[index - 1].cumulative, paid);

        FHE.allowThis(paid);
        FHE.allow(paid, employer);
        FHE.allow(paid, employee);
        FHE.allowThis(cumulative);
        FHE.allow(cumulative, employee);

        history.push(Payslip({amount: paid, cumulative: cumulative, paidAt: uint64(block.timestamp)}));
        emit PayslipIssued(employer, employee, index);
    }
}
