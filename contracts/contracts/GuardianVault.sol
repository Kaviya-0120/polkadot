// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title GuardianVault
 * @notice Secure asset custody contract. Users deposit assets here to enable
 *         automated protection. DefenseExecutor can quarantine assets when threats
 *         are detected. Users can always withdraw via a time-delayed rescue path.
 */
contract GuardianVault {
    struct VaultEntry {
        uint256 balance;
        bool quarantined;
        uint256 quarantineExpiry;
        address recoveryAddress;
    }

    address public owner;
    address public defenseExecutor;

    mapping(address => VaultEntry) private vaults;

    uint256 public constant QUARANTINE_DURATION = 48 hours;
    uint256 public constant RESCUE_DELAY = 48 hours;

    // Rescue requests: wallet => requestTime
    mapping(address => uint256) public rescueRequests;

    event Deposited(address indexed wallet, uint256 amount, uint256 timestamp);
    event Withdrawn(address indexed wallet, uint256 amount, uint256 timestamp);
    event Quarantined(address indexed wallet, uint256 expiry, uint256 timestamp);
    event QuarantineLifted(address indexed wallet, uint256 timestamp);
    event RescueRequested(address indexed wallet, uint256 availableAt);
    event RescueExecuted(address indexed wallet, address indexed to, uint256 amount);
    event RecoveryAddressSet(address indexed wallet, address indexed recovery);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }

    modifier onlyDefenseExecutor() {
        require(msg.sender == defenseExecutor, "Not DefenseExecutor");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function setDefenseExecutor(address _executor) external onlyOwner {
        defenseExecutor = _executor;
    }

    function setRecoveryAddress(address recovery) external {
        require(recovery != address(0), "Zero address");
        vaults[msg.sender].recoveryAddress = recovery;
        emit RecoveryAddressSet(msg.sender, recovery);
    }

    function deposit() external payable {
        require(msg.value > 0, "No value sent");
        vaults[msg.sender].balance += msg.value;
        emit Deposited(msg.sender, msg.value, block.timestamp);
    }

    function withdraw(uint256 amount) external {
        VaultEntry storage entry = vaults[msg.sender];
        require(entry.balance >= amount, "Insufficient balance");
        require(!entry.quarantined || block.timestamp >= entry.quarantineExpiry, "Assets quarantined");

        entry.balance -= amount;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "Transfer failed");

        emit Withdrawn(msg.sender, amount, block.timestamp);
    }

    /**
     * @notice Called by DefenseExecutor to quarantine a wallet's assets.
     */
    function quarantine(address wallet) external onlyDefenseExecutor {
        VaultEntry storage entry = vaults[wallet];
        entry.quarantined = true;
        entry.quarantineExpiry = block.timestamp + QUARANTINE_DURATION;
        emit Quarantined(wallet, entry.quarantineExpiry, block.timestamp);
    }

    function liftQuarantine(address wallet) external onlyOwner {
        vaults[wallet].quarantined = false;
        vaults[wallet].quarantineExpiry = 0;
        emit QuarantineLifted(wallet, block.timestamp);
    }

    /**
     * @notice Request emergency rescue — initiates 48h timelock.
     */
    function requestRescue() external {
        rescueRequests[msg.sender] = block.timestamp + RESCUE_DELAY;
        emit RescueRequested(msg.sender, rescueRequests[msg.sender]);
    }

    /**
     * @notice Execute rescue after timelock expires.
     */
    function executeRescue() external {
        uint256 available = rescueRequests[msg.sender];
        require(available > 0 && block.timestamp >= available, "Timelock active");

        VaultEntry storage entry = vaults[msg.sender];
        uint256 amount = entry.balance;
        require(amount > 0, "Nothing to rescue");

        address to = entry.recoveryAddress != address(0)
            ? entry.recoveryAddress
            : msg.sender;

        entry.balance = 0;
        entry.quarantined = false;
        rescueRequests[msg.sender] = 0;

        (bool ok, ) = payable(to).call{value: amount}("");
        require(ok, "Transfer failed");

        emit RescueExecuted(msg.sender, to, amount);
    }

    function getVault(address wallet)
        external
        view
        returns (
            uint256 balance,
            bool quarantined,
            uint256 quarantineExpiry,
            address recoveryAddress
        )
    {
        VaultEntry memory e = vaults[wallet];
        return (e.balance, e.quarantined, e.quarantineExpiry, e.recoveryAddress);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        owner = newOwner;
    }

    receive() external payable {
        vaults[msg.sender].balance += msg.value;
    }
}
