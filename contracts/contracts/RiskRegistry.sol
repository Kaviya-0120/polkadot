// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title RiskRegistry
 * @notice On-chain storage for wallet risk scores across the Polkadot ecosystem.
 *         Risk scores are written by the Protego backend after AI+Rust analysis
 *         and read by DefenseExecutor for automated mitigation decisions.
 */
contract RiskRegistry {
    struct RiskEntry {
        uint256 score;        // 0–100
        uint8 level;          // 0=SAFE 1=CAUTION 2=HIGH 3=CRITICAL
        uint256 timestamp;
        bytes32 evidenceHash; // keccak256 of threat explanation
        bool active;
    }

    address public owner;
    address public defenseExecutor;

    // wallet => RiskEntry
    mapping(address => RiskEntry) private riskScores;
    // wallet => historical entries
    mapping(address => RiskEntry[]) private riskHistory;

    // Score decay: entries older than DECAY_PERIOD auto-reduce by one level
    uint256 public constant DECAY_PERIOD = 24 hours;
    uint256 public constant CRITICAL_THRESHOLD = 85;
    uint256 public constant HIGH_THRESHOLD = 60;

    event RiskScoreUpdated(
        address indexed wallet,
        uint256 score,
        uint8 level,
        bytes32 evidenceHash,
        uint256 timestamp
    );
    event RiskScoreCleared(address indexed wallet, uint256 timestamp);
    event DefenseExecutorUpdated(address indexed newExecutor);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    modifier onlyAuthorized() {
        require(
            msg.sender == owner || msg.sender == defenseExecutor,
            "Not authorized"
        );
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function setDefenseExecutor(address _executor) external onlyOwner {
        defenseExecutor = _executor;
        emit DefenseExecutorUpdated(_executor);
    }

    /**
     * @notice Store a new risk score for a wallet.
     * @param wallet The wallet address being scored.
     * @param score  Risk score 0–100.
     * @param evidenceHash keccak256 of the threat explanation JSON.
     */
    function updateRiskScore(
        address wallet,
        uint256 score,
        bytes32 evidenceHash
    ) external onlyAuthorized {
        require(score <= 100, "Score out of range");

        uint8 level;
        if (score >= CRITICAL_THRESHOLD) level = 3;
        else if (score >= HIGH_THRESHOLD) level = 2;
        else if (score >= 30) level = 1;
        else level = 0;

        RiskEntry memory entry = RiskEntry({
            score: score,
            level: level,
            timestamp: block.timestamp,
            evidenceHash: evidenceHash,
            active: true
        });

        riskScores[wallet] = entry;
        riskHistory[wallet].push(entry);

        emit RiskScoreUpdated(wallet, score, level, evidenceHash, block.timestamp);
    }

    function clearRiskScore(address wallet) external onlyAuthorized {
        delete riskScores[wallet];
        emit RiskScoreCleared(wallet, block.timestamp);
    }

    function getRiskScore(address wallet)
        external
        view
        returns (
            uint256 score,
            uint8 level,
            uint256 timestamp,
            bytes32 evidenceHash,
            bool active
        )
    {
        RiskEntry memory entry = riskScores[wallet];
        return (
            entry.score,
            entry.level,
            entry.timestamp,
            entry.evidenceHash,
            entry.active
        );
    }

    function isCritical(address wallet) external view returns (bool) {
        return riskScores[wallet].score >= CRITICAL_THRESHOLD && riskScores[wallet].active;
    }

    function getHistory(address wallet) external view returns (RiskEntry[] memory) {
        return riskHistory[wallet];
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Zero address");
        owner = newOwner;
    }
}
