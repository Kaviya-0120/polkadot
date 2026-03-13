// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./RiskRegistry.sol";
import "./GuardianVault.sol";

/**
 * @title DefenseExecutor
 * @notice Automated on-chain defense engine. Triggered by the Protego backend
 *         when a transaction or XCM event exceeds the critical risk threshold.
 *         Executes mitigation actions: wallet flag, asset quarantine, alert broadcast.
 */
contract DefenseExecutor {
    enum ActionType {
        WALLET_FLAGGED,
        ASSETS_QUARANTINED,
        TRANSFER_BLOCKED,
        XCM_THREAT_DETECTED,
        ALLOWANCE_ALERT
    }

    struct DefenseEvent {
        address wallet;
        ActionType action;
        uint256 riskScore;
        string threatType;
        uint256 timestamp;
        bytes32 txHash;
    }

    address public owner;
    RiskRegistry public riskRegistry;
    GuardianVault public guardianVault;

    DefenseEvent[] public defenseEvents;

    // Wallet => blocked until timestamp
    mapping(address => uint256) public blockedUntil;

    uint256 public constant BLOCK_DURATION = 24 hours;
    uint256 public constant CRITICAL_THRESHOLD = 85;

    event DefenseTriggered(
        address indexed wallet,
        ActionType action,
        uint256 riskScore,
        string threatType,
        uint256 timestamp
    );
    event WalletBlocked(address indexed wallet, uint256 blockedUntil);
    event WalletUnblocked(address indexed wallet);
    event XCMThreatDetected(
        address indexed origin,
        uint32 destinationChain,
        uint256 amount,
        uint256 riskScore
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    constructor(address _riskRegistry, address _guardianVault) {
        owner = msg.sender;
        riskRegistry = RiskRegistry(_riskRegistry);
        guardianVault = GuardianVault(payable(_guardianVault));
    }

    /**
     * @notice Main defense trigger. Called by Protego backend when risk >= threshold.
     */
    function triggerDefense(
        address wallet,
        uint256 riskScore,
        string calldata threatType,
        bytes32 evidenceHash
    ) external onlyOwner {
        require(riskScore >= CRITICAL_THRESHOLD, "Score below threshold");

        // 1. Update risk registry
        riskRegistry.updateRiskScore(wallet, riskScore, evidenceHash);

        // 2. Block wallet for 24h
        blockedUntil[wallet] = block.timestamp + BLOCK_DURATION;
        emit WalletBlocked(wallet, blockedUntil[wallet]);

        // 3. Record defense event
        ActionType action = ActionType.WALLET_FLAGGED;
        defenseEvents.push(DefenseEvent({
            wallet: wallet,
            action: action,
            riskScore: riskScore,
            threatType: threatType,
            timestamp: block.timestamp,
            txHash: evidenceHash
        }));

        emit DefenseTriggered(wallet, action, riskScore, threatType, block.timestamp);
    }

    /**
     * @notice Trigger quarantine — move assets in GuardianVault to locked state.
     */
    function triggerQuarantine(
        address wallet,
        uint256 riskScore,
        string calldata threatType,
        bytes32 evidenceHash
    ) external onlyOwner {
        riskRegistry.updateRiskScore(wallet, riskScore, evidenceHash);
        guardianVault.quarantine(wallet);

        defenseEvents.push(DefenseEvent({
            wallet: wallet,
            action: ActionType.ASSETS_QUARANTINED,
            riskScore: riskScore,
            threatType: threatType,
            timestamp: block.timestamp,
            txHash: evidenceHash
        }));

        emit DefenseTriggered(wallet, ActionType.ASSETS_QUARANTINED, riskScore, threatType, block.timestamp);
    }

    /**
     * @notice Log an XCM cross-chain threat.
     */
    function reportXCMThreat(
        address origin,
        uint32 destinationChain,
        uint256 amount,
        uint256 riskScore,
        bytes32 evidenceHash
    ) external onlyOwner {
        if (riskScore >= CRITICAL_THRESHOLD) {
            riskRegistry.updateRiskScore(origin, riskScore, evidenceHash);
            blockedUntil[origin] = block.timestamp + BLOCK_DURATION;
        }

        defenseEvents.push(DefenseEvent({
            wallet: origin,
            action: ActionType.XCM_THREAT_DETECTED,
            riskScore: riskScore,
            threatType: "XCM_CROSS_CHAIN_TRANSFER",
            timestamp: block.timestamp,
            txHash: evidenceHash
        }));

        emit XCMThreatDetected(origin, destinationChain, amount, riskScore);
        emit DefenseTriggered(origin, ActionType.XCM_THREAT_DETECTED, riskScore, "XCM_THREAT", block.timestamp);
    }

    function isBlocked(address wallet) external view returns (bool) {
        return block.timestamp < blockedUntil[wallet];
    }

    function getDefenseEvents() external view returns (DefenseEvent[] memory) {
        return defenseEvents;
    }

    function getRecentEvents(uint256 count) external view returns (DefenseEvent[] memory) {
        uint256 total = defenseEvents.length;
        uint256 size = count > total ? total : count;
        DefenseEvent[] memory recent = new DefenseEvent[](size);
        for (uint256 i = 0; i < size; i++) {
            recent[i] = defenseEvents[total - size + i];
        }
        return recent;
    }

    function unblockWallet(address wallet) external onlyOwner {
        blockedUntil[wallet] = 0;
        emit WalletUnblocked(wallet);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        owner = newOwner;
    }
}
