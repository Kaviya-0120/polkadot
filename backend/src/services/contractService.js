// backend/src/services/contractService.js
// Routes primary risk evaluation through SecurityOracle → PVM Rust module
import { ethers } from "ethers";
import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MOCK = process.env.MOCK_CONTRACTS === "true";

const SECURITY_ORACLE_ABI = [
  "function evaluateTransaction(address wallet, tuple(bytes4 methodSig, uint256 approvalAmount, bool isUnknownContract, uint64 contractAgeHours, bool isVerified, uint256 transferValueWei, uint256 walletBalanceWei, uint32 txCountLastHour, bool recipientFlagged, uint32 gasPriceGwei, uint32 avgGasPriceGwei, bool isXcmTransfer, uint32 xcmCountLast10Min, uint256 xcmValueUsdScaled) meta) external returns (tuple(uint256 scoreScaled, uint8 level, uint32 ruleFingerprint, uint32 ruleFlags))",
  "event PVMEvaluated(address indexed wallet, uint256 scoreScaled, uint8 level, uint32 ruleFlags, uint32 ruleFingerprint, bool defenseTrigger, bytes32 txHash)",
  "function mockPvm() external view returns (bool)",
];

const RISK_REGISTRY_ABI = [
  "function getRiskScore(address wallet) external view returns (uint256, uint8, uint256, bytes32, bool)",
  "function isCritical(address wallet) external view returns (bool)",
];

const DEFENSE_EXECUTOR_ABI = [
  "function isBlocked(address wallet) external view returns (bool)",
  "function getRecentEvents(uint256 count) external view returns (tuple(address wallet, uint8 action, uint256 riskScore, string threatType, uint256 timestamp, bytes32 txHash)[])",
];

export const RULE_FLAGS = {
  UNLIMITED_APPROVAL: 1, MALICIOUS_SIG: 2, UNKNOWN_CONTRACT: 4,
  NEW_CONTRACT: 8, UNVERIFIED_CONTRACT: 16, LARGE_TRANSFER: 32,
  HIGH_VELOCITY: 64, FLAGGED_RECIPIENT: 128, GAS_ANOMALY: 256,
  XCM_VELOCITY: 512, XCM_LARGE_VALUE: 1024,
};

export function decodeRuleFlags(flags) {
  return Object.entries(RULE_FLAGS)
    .filter(([, bit]) => (flags & bit) !== 0)
    .map(([name]) => name);
}

let provider, signer, securityOracle, riskRegistry, defenseExecutor;

function getAddresses() {
  const p = join(__dirname, "../contracts/addresses.json");
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8"));
  return {
    securityOracle: process.env.SECURITY_ORACLE_ADDRESS || "0x0",
    riskRegistry: process.env.RISK_REGISTRY_ADDRESS || "0x0",
    defenseExecutor: process.env.DEFENSE_EXECUTOR_ADDRESS || "0x0",
    mockPvm: true,
  };
}

export function initContracts() {
  if (MOCK) return;
  try {
    provider = new ethers.JsonRpcProvider(process.env.POLKADOT_HUB_RPC);
    signer = new ethers.Wallet(process.env.BACKEND_PRIVATE_KEY, provider);
    const a = getAddresses();
    securityOracle = new ethers.Contract(a.securityOracle, SECURITY_ORACLE_ABI, signer);
    riskRegistry = new ethers.Contract(a.riskRegistry, RISK_REGISTRY_ABI, signer);
    defenseExecutor = new ethers.Contract(a.defenseExecutor, DEFENSE_EXECUTOR_ABI, signer);
    console.log("SecurityOracle (PVM bridge):", a.securityOracle);
    console.log("Mock PVM:", a.mockPvm);
  } catch (err) {
    console.warn("Contract init failed:", err.message);
  }
}

export function buildTxMetadata(txData) {
  const methodSig = (txData.calldata?.slice(0, 10) || "0x00000000").padEnd(10, "0");
  const isApprove = methodSig.toLowerCase() === "0x095ea7b3";
  let approvalAmount = 0n;
  if (isApprove && txData.calldata?.length >= 74) {
    try { approvalAmount = BigInt("0x" + txData.calldata.slice(42, 74)); } catch {}
  }
  const toWei = (v) => { try { return ethers.parseEther(String(v || "0")); } catch { return 0n; } };
  return {
    methodSig,
    approvalAmount,
    isUnknownContract: !!(txData.isUnknownContract || !txData.to),
    contractAgeHours: BigInt(Math.round(txData.contractAge || 720)),
    isVerified: txData.isVerified !== false,
    transferValueWei: toWei(txData.value),
    walletBalanceWei: toWei(txData.walletBalance || "1"),
    txCountLastHour: Math.min(txData.txCountLastHour || 0, 0xFFFFFFFF),
    recipientFlagged: !!(txData.recipientFlagged),
    gasPriceGwei: txData.gasPriceGwei || 30,
    avgGasPriceGwei: txData.avgGasPriceGwei || 30,
    isXcmTransfer: !!(txData.isXcm),
    xcmCountLast10Min: txData.xcmCountLast10Min || 0,
    xcmValueUsdScaled: BigInt(Math.round((parseFloat(txData.xcmValueUsd || 0)) * 1_000_000)),
  };
}

export async function evaluateViaPVM(wallet, txData) {
  const meta = buildTxMetadata(txData);
  if (MOCK || !securityOracle) return _mockPVMResult(meta, wallet);
  try {
    const tx = await securityOracle.evaluateTransaction(wallet, meta);
    const receipt = await tx.wait();
    const iface = new ethers.Interface(SECURITY_ORACLE_ABI);
    for (const log of receipt.logs) {
      try {
        const parsed = iface.parseLog(log);
        if (parsed?.name === "PVMEvaluated") {
          const { scoreScaled, level, ruleFlags, ruleFingerprint, defenseTrigger, txHash } = parsed.args;
          return {
            source: "pvm-on-chain", txHash: receipt.hash, wallet,
            score: Number(scoreScaled) / 100, scoreScaled: Number(scoreScaled),
            level: Number(level), levelName: ["SAFE","MEDIUM","HIGH","CRITICAL"][Number(level)],
            ruleFlags: Number(ruleFlags), ruleFingerprint: Number(ruleFingerprint),
            rulesFired: decodeRuleFlags(Number(ruleFlags)), defenseTrigger,
            evidenceHash: txHash,
          };
        }
      } catch {}
    }
  } catch (err) {
    console.error("SecurityOracle/PVM call failed:", err.message);
  }
  return _mockPVMResult(meta, wallet);
}

function _mockPVMResult(meta, wallet) {
  const sig = typeof meta.methodSig === "string" ? meta.methodSig.toLowerCase() : "0x";
  let score = 0, flags = 0;
  if (sig === "0x095ea7b3" && meta.approvalAmount >= BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff".slice(0,64))) { score += 70; flags |= 1; }
  if (sig === "0x853828b6") { score += 50; flags |= 2; }
  if (meta.isUnknownContract) { score += 15; flags |= 4; }
  if (Number(meta.contractAgeHours) < 72) { score += 25; flags |= 8; }
  if (!meta.isVerified) { score += 10; flags |= 16; }
  if (meta.recipientFlagged) { score += 50; flags |= 128; }
  if (meta.txCountLastHour > 10) { score += 30; flags |= 64; }
  if (meta.isXcmTransfer && meta.xcmCountLast10Min >= 6) { score += 40; flags |= 512; }
  score = Math.min(score, 100);
  const level = score >= 85 ? 3 : score >= 60 ? 2 : score >= 30 ? 1 : 0;
  return {
    source: "pvm-mock", txHash: `0xmock_pvm_${Date.now().toString(16)}`, wallet,
    score, scoreScaled: score * 100, level,
    levelName: ["SAFE","MEDIUM","HIGH","CRITICAL"][level],
    ruleFlags: flags, ruleFingerprint: flags ^ 0x9e3779b9,
    rulesFired: decodeRuleFlags(flags), defenseTrigger: score >= 85,
    evidenceHash: `0x${(flags ^ score).toString(16).padStart(64,"0")}`,
  };
}

export async function getRecentDefenseEvents(count = 20) {
  if (MOCK || !defenseExecutor) return [];
  try { return await defenseExecutor.getRecentEvents(count); } catch { return []; }
}

export async function getWalletRisk(wallet) {
  if (MOCK || !riskRegistry) return null;
  try {
    const [score, level, ts, hash, active] = await riskRegistry.getRiskScore(wallet);
    return { score: Number(score), level: Number(level), timestamp: Number(ts), active };
  } catch { return null; }
}
