// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./RiskRegistry.sol";
import "./DefenseExecutor.sol";

/**
 * @title SecurityOracle
 * @notice PVM Risk Engine Bridge for the Protego security system.
 *
 * This contract is the core of Protego's PolkaVM integration.
 * It:
 *   1. Accepts transaction metadata from users or the backend
 *   2. Calls the Rust PVM module via a PolkaVM precompile staticcall
 *   3. Decodes the risk score returned by the Rust engine
 *   4. Writes the score to RiskRegistry
 *   5. Calls DefenseExecutor if the score exceeds the critical threshold
 *
 * PolkaVM Precompile Model
 * ─────────────────────────
 * On Polkadot Hub EVM, PolkaVM modules are exposed as precompile addresses.
 * The Rust pvm-risk-engine module is deployed at PVM_PRECOMPILE_ADDRESS.
 * This contract calls it with staticcall, passing ABI-encoded TxMetadata
 * and receiving ABI-encoded RiskResult.
 *
 * Solidity → staticcall(PVM_PRECOMPILE_ADDRESS, encode(TxMetadata))
 *          ← decode(result) → (scoreScaled, level, ruleFingerprint, ruleFlags)
 *
 * In local development (MOCK_PVM = true), the precompile call is skipped
 * and a mock score is used so the system runs without a PVM node.
 */
contract SecurityOracle {

    // ── PVM Precompile Configuration ────────────────────────────────────────
    // On Polkadot Hub: PVM modules are registered at deterministic addresses
    // in the 0x0000...0800-0x0000...08FF range.
    address public constant PVM_PRECOMPILE_ADDRESS =
        address(0x0000000000000000000000000000000000000801);

    uint256 public constant CRITICAL_THRESHOLD = 85;
    uint256 public constant HIGH_THRESHOLD     = 60;
    uint256 public constant GAS_FOR_PVM_CALL   = 500_000;

    // ── State ────────────────────────────────────────────────────────────────
    address public owner;
    RiskRegistry  public riskRegistry;
    DefenseExecutor public defenseExecutor;

    bool public mockPvm;  // true = skip precompile call (local dev)

    // ── Events ───────────────────────────────────────────────────────────────
    event PVMEvaluated(
        address indexed wallet,
        uint256 scoreScaled,
        uint8   level,
        uint32  ruleFlags,
        uint32  ruleFingerprint,
        bool    defenseTrigger,
        bytes32 txHash
    );
    event PVMCallFailed(address indexed wallet, bytes lowLevelError);
    event MockPVMToggled(bool mockEnabled);

    // ── Structs ──────────────────────────────────────────────────────────────

    /**
     * @dev Mirrors TxMetadata in Rust lib.rs.
     * Packed into ABI bytes and passed to the PVM module.
     */
    struct TxMetadata {
        bytes4  methodSig;
        uint256 approvalAmount;
        bool    isUnknownContract;
        uint64  contractAgeHours;
        bool    isVerified;
        uint256 transferValueWei;
        uint256 walletBalanceWei;
        uint32  txCountLastHour;
        bool    recipientFlagged;
        uint32  gasPriceGwei;
        uint32  avgGasPriceGwei;
        bool    isXcmTransfer;
        uint32  xcmCountLast10Min;
        uint256 xcmValueUsdScaled; // ×1e6
    }

    struct RiskResult {
        uint256 scoreScaled;      // 0–10000 (÷100 for float score)
        uint8   level;            // 0=SAFE 1=MEDIUM 2=HIGH 3=CRITICAL
        uint32  ruleFingerprint;
        uint32  ruleFlags;
    }

    // ── Rule flag constants (mirrors Rust lib.rs) ─────────────────────────
    uint32 public constant RULE_UNLIMITED_APPROVAL  = 1;
    uint32 public constant RULE_MALICIOUS_SIG        = 2;
    uint32 public constant RULE_UNKNOWN_CONTRACT     = 4;
    uint32 public constant RULE_NEW_CONTRACT         = 8;
    uint32 public constant RULE_UNVERIFIED_CONTRACT  = 16;
    uint32 public constant RULE_LARGE_TRANSFER       = 32;
    uint32 public constant RULE_HIGH_VELOCITY        = 64;
    uint32 public constant RULE_FLAGGED_RECIPIENT    = 128;
    uint32 public constant RULE_GAS_ANOMALY          = 256;
    uint32 public constant RULE_XCM_VELOCITY         = 512;
    uint32 public constant RULE_XCM_LARGE_VALUE      = 1024;

    // ── Constructor ──────────────────────────────────────────────────────────
    constructor(
        address _riskRegistry,
        address _defenseExecutor,
        bool    _mockPvm
    ) {
        owner           = msg.sender;
        riskRegistry    = RiskRegistry(_riskRegistry);
        defenseExecutor = DefenseExecutor(_defenseExecutor);
        mockPvm         = _mockPvm;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    // ── Primary Entry Point ──────────────────────────────────────────────────

    /**
     * @notice Evaluate a transaction's risk using the PVM Rust engine.
     *         Stores the result on-chain and triggers defense if needed.
     * @param wallet  The wallet address submitting the transaction.
     * @param meta    Decoded transaction metadata.
     * @return result The RiskResult from the PVM module.
     */
    function evaluateTransaction(
        address wallet,
        TxMetadata calldata meta
    ) external returns (RiskResult memory result) {
        // 1. Call the PVM Rust module
        result = _callPVMModule(wallet, meta);

        // 2. Compute evidence hash (fingerprint of risk result + metadata)
        bytes32 evidenceHash = keccak256(abi.encode(
            result.ruleFingerprint,
            result.ruleFlags,
            meta.methodSig,
            block.timestamp
        ));

        // 3. Convert scaled score to 0-100 range for RiskRegistry
        uint256 score = result.scoreScaled / 100;

        // 4. Write to on-chain RiskRegistry
        riskRegistry.updateRiskScore(wallet, score, evidenceHash);

        // 5. Trigger automated defense if critical
        bool triggered = false;
        if (score >= CRITICAL_THRESHOLD) {
            string memory threatType = _ruleToThreatType(result.ruleFlags);
            defenseExecutor.triggerDefense(wallet, score, threatType, evidenceHash);
            triggered = true;
        }

        emit PVMEvaluated(
            wallet,
            result.scoreScaled,
            result.level,
            result.ruleFlags,
            result.ruleFingerprint,
            triggered,
            evidenceHash
        );

        return result;
    }

    /**
     * @notice Evaluate and return score without writing to RiskRegistry.
     *         Useful for pre-flight checks before signing.
     */
    function previewRisk(TxMetadata calldata meta)
        external
        view
        returns (uint256 score, uint8 level, uint32 ruleFlags)
    {
        // staticcall version — no state changes
        bytes memory input = _encodeTxMetadata(meta);
        (bool ok, bytes memory data) = PVM_PRECOMPILE_ADDRESS
            .staticcall{gas: GAS_FOR_PVM_CALL}(input);

        if (!ok || data.length < 128 || mockPvm) {
            uint256 mockScore = _mockScore(meta);
            return (
                mockScore,
                mockScore >= 85 ? 3 : mockScore >= 60 ? 2 : mockScore >= 30 ? 1 : 0,
                _mockRuleFlags(meta)
            );
        }

        RiskResult memory r = _decodeRiskResult(data);
        return (r.scoreScaled / 100, r.level, r.ruleFlags);
    }

    // ── Internal: PVM Call ────────────────────────────────────────────────────

    function _callPVMModule(
        address wallet,
        TxMetadata calldata meta
    ) internal returns (RiskResult memory) {
        if (mockPvm) {
            return _mockPVMResult(meta);
        }

        bytes memory input = _encodeTxMetadata(meta);

        (bool ok, bytes memory data) = PVM_PRECOMPILE_ADDRESS
            .call{gas: GAS_FOR_PVM_CALL}(input);

        if (!ok || data.length < 128) {
            emit PVMCallFailed(wallet, data);
            // Graceful fallback to deterministic mock scoring
            return _mockPVMResult(meta);
        }

        return _decodeRiskResult(data);
    }

    // ── Internal: ABI Encoding/Decoding ──────────────────────────────────────

    /**
     * @dev Encodes TxMetadata to the 7-word (224 byte) format the PVM module expects.
     * This must exactly match decode_metadata() in pvm-risk-engine/src/lib.rs
     */
    function _encodeTxMetadata(TxMetadata calldata m)
        internal pure returns (bytes memory)
    {
        return abi.encodePacked(
            m.methodSig,         bytes28(0),  // word 0: bytes4 right-padded
            m.approvalAmount,                 // word 1: uint256
            uint8(m.isUnknownContract ? 1 : 0), bytes23(0), m.contractAgeHours, // word 2
            uint8(m.isVerified ? 1 : 0),
            m.transferValueWei,               // word 3
            m.walletBalanceWei,               // word 4
            m.txCountLastHour,                // word 5 (packed)
            uint8(m.recipientFlagged ? 1 : 0),
            m.gasPriceGwei,
            m.avgGasPriceGwei,
            uint8(m.isXcmTransfer ? 1 : 0),  // word 6
            m.xcmCountLast10Min,
            m.xcmValueUsdScaled
        );
    }

    /**
     * @dev Decodes the 128-byte result from the PVM module.
     * Matches encode_result() in pvm-risk-engine/src/lib.rs
     */
    function _decodeRiskResult(bytes memory data)
        internal pure returns (RiskResult memory r)
    {
        require(data.length >= 128, "PVM result too short");
        (r.scoreScaled, r.level, r.ruleFingerprint, r.ruleFlags) =
            abi.decode(data, (uint256, uint8, uint32, uint32));
    }

    // ── Internal: Mock PVM (dev fallback) ────────────────────────────────────

    function _mockPVMResult(TxMetadata calldata m)
        internal pure returns (RiskResult memory r)
    {
        uint256 score = _mockScore(m);
        r.scoreScaled    = score * 100;
        r.level          = score >= 85 ? 3 : score >= 60 ? 2 : score >= 30 ? 1 : 0;
        r.ruleFlags      = _mockRuleFlags(m);
        r.ruleFingerprint = uint32(uint256(keccak256(abi.encode(r.ruleFlags))));
    }

    function _mockScore(TxMetadata calldata m) internal pure returns (uint256 score) {
        if (m.methodSig == bytes4(0x095ea7b3) && m.approvalAmount == type(uint256).max) score += 70;
        if (m.methodSig == bytes4(0x853828b6)) score += 50;
        if (m.isUnknownContract) score += 15;
        if (m.contractAgeHours < 72) score += 25;
        if (!m.isVerified) score += 10;
        if (m.walletBalanceWei > 0 && m.transferValueWei * 100 / m.walletBalanceWei > 80) score += 40;
        if (m.txCountLastHour > 10) score += 30;
        if (m.recipientFlagged) score += 50;
        if (m.isXcmTransfer && m.xcmCountLast10Min >= 6) score += 40;
        return score > 100 ? 100 : score;
    }

    function _mockRuleFlags(TxMetadata calldata m) internal pure returns (uint32 flags) {
        if (m.methodSig == bytes4(0x095ea7b3) && m.approvalAmount == type(uint256).max)
            flags |= RULE_UNLIMITED_APPROVAL;
        if (m.methodSig == bytes4(0x853828b6)) flags |= RULE_MALICIOUS_SIG;
        if (m.isUnknownContract)   flags |= RULE_UNKNOWN_CONTRACT;
        if (m.contractAgeHours < 72) flags |= RULE_NEW_CONTRACT;
        if (!m.isVerified)         flags |= RULE_UNVERIFIED_CONTRACT;
        if (m.recipientFlagged)    flags |= RULE_FLAGGED_RECIPIENT;
        if (m.txCountLastHour > 10) flags |= RULE_HIGH_VELOCITY;
        if (m.isXcmTransfer && m.xcmCountLast10Min >= 6) flags |= RULE_XCM_VELOCITY;
    }

    // ── Internal: Rule → Threat Type string ──────────────────────────────────
    function _ruleToThreatType(uint32 flags) internal pure returns (string memory) {
        if (flags & RULE_UNLIMITED_APPROVAL != 0)  return "UNLIMITED_ERC20_APPROVAL";
        if (flags & RULE_MALICIOUS_SIG != 0)        return "MALICIOUS_METHOD_SIGNATURE";
        if (flags & RULE_FLAGGED_RECIPIENT != 0)    return "FLAGGED_RECIPIENT";
        if (flags & RULE_XCM_VELOCITY != 0)         return "XCM_VELOCITY_ATTACK";
        if (flags & RULE_XCM_LARGE_VALUE != 0)      return "XCM_LARGE_VALUE";
        if (flags & RULE_HIGH_VELOCITY != 0)        return "TRANSACTION_VELOCITY";
        return "HIGH_RISK_TRANSACTION";
    }

    // ── Admin ────────────────────────────────────────────────────────────────
    function setMockPvm(bool enabled) external onlyOwner {
        mockPvm = enabled;
        emit MockPVMToggled(enabled);
    }

    function setContracts(address _registry, address _executor) external onlyOwner {
        riskRegistry    = RiskRegistry(_registry);
        defenseExecutor = DefenseExecutor(_executor);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        owner = newOwner;
    }
}
