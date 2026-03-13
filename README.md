# Protego — PVM Security Firewall for Web3

**Polkadot Solidity Hackathon — PVM Smart Contract Track**

Protego is a hybrid Solidity + Rust security system. Smart contracts call a Rust risk engine compiled to PolkaVM (RISC-V) bytecode, which runs inside the Polkadot Hub EVM call frame to score transactions before they execute.

---

## Architecture

```
User transaction
      │
      ▼
SecurityOracle.sol  (Solidity entry point)
      │
      │  staticcall → 0x0000...0801  (PVM precompile address)
      │  input:  abi.encode(TxMetadata)   [224 bytes]
      │
      ▼
PolkaVM Runtime  ←── pvm_evaluate_risk()  [Rust, riscv32emac]
      │
      │  output: abi.decode → (scoreScaled, level, ruleFlags, fingerprint)
      │                        [128 bytes]
      ▼
RiskRegistry.sol       — score stored per wallet
      │
      ▼
DefenseExecutor.sol    — fires if score ≥ 85
      │
      ▼
GuardianVault.sol      — quarantines assets (48h timelock)
```

**PVM qualification:** The Rust module compiles to `riscv32emac-unknown-none-elf`. The Solidity contract calls it via `staticcall` to a precompile address. Risk scoring runs inside the EVM call frame — not off-chain.

---

## Structure

```
protego/
├── pvm-risk-engine/         Rust PVM coprocessor
│   ├── src/lib.rs           evaluate_risk() — no_std, on-chain target
│   ├── src/server.rs        dev server (mirrors on-chain logic)
│   └── Cargo.toml
│
├── contracts/               Solidity — Polkadot Hub EVM
│   └── contracts/
│       ├── SecurityOracle.sol     PVM bridge
│       ├── RiskRegistry.sol       on-chain risk scores
│       ├── DefenseExecutor.sol    automated mitigation
│       └── GuardianVault.sol      asset quarantine
│
├── backend/                 Node.js orchestration layer
│   └── src/
│       ├── routes/          API endpoints
│       └── services/
│           ├── riskEngine.js        PVM-first pipeline
│           └── contractService.js   on-chain interface
│
├── frontend/                React dashboard — 5 functional pages
│   └── src/pages/
│       ├── DashboardPage.tsx
│       ├── AnalyzerPage.tsx
│       ├── SimulatorPage.tsx
│       ├── XCMMonitorPage.tsx
│       └── DefenseEventsPage.tsx
│
├── ai-model/                Python GBT — analytics enrichment only
└── xcm-monitor/             XCM event watcher (real or simulated)
```

---

## Run Locally

**Requirements:** Node.js ≥ 18, Rust (optional), Python 3.9+ (optional)

### Step 1 — Backend

```bash
cd backend
npm install
npm run dev
# http://localhost:3000
```

### Step 2 — Frontend

```bash
cd frontend
npm install
npm run dev
# http://localhost:5173
```

### Step 3 — PVM Engine (recommended)

```bash
cd pvm-risk-engine
cargo run --release --features server --bin protego-pvm-server
# http://localhost:3003/pvm/health
```

### Step 4 — XCM Monitor (optional)

```bash
cd xcm-monitor
npm install && npm start
# Simulates XCM traffic; attack burst every ~45s
```

### Step 5 — AI Model (optional)

```bash
cd ai-model
pip install -r requirements.txt && python server.py
# http://localhost:3002
```

### Verify

```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/engine-status
```

---

## Deploy Contracts

```bash
cd contracts
npm install

# Local
npx hardhat node
npx hardhat run scripts/deploy.js --network localhost

# Polkadot Hub EVM
# Set POLKADOT_HUB_RPC and BACKEND_PRIVATE_KEY in backend/.env
npx hardhat run scripts/deploy.js --network polkadot_hub
```

After deploy: set `MOCK_CONTRACTS=false` in `backend/.env`.

## Build PVM Binary

```bash
cd pvm-risk-engine
rustup target add riscv32emac-unknown-none-elf
./build-pvm.sh pvm          # → dist/protego_pvm.polkavm
./build-pvm.sh test         # run unit tests
```

---

## Risk Rules (Rust — 11 deterministic rules)

| Rule | +Points | Trigger |
|------|---------|---------|
| UNLIMITED_APPROVAL | 70 | MaxUint256 ERC-20 approve |
| MALICIOUS_SIG / FLAGGED_RECIPIENT | 50 each | drain signature / threat DB |
| LARGE_TRANSFER / XCM_VELOCITY | 40 each | >80% balance / 6+ XCM in 10min |
| HIGH_VELOCITY / XCM_LARGE_VALUE | 30 each | >10 tx/hr / XCM >$10k |
| NEW_CONTRACT | 25 | <72 hours old |
| UNKNOWN_CONTRACT | 15 | unregistered address |
| UNVERIFIED_CONTRACT / GAS_ANOMALY | 10 each | unverified source / 3× avg gas |

Score ≥ 85 = CRITICAL → DefenseExecutor auto-fires.

## API

```
POST /api/analyze-transaction    full PVM pipeline
POST /api/simulate-attack        preset attack vectors
GET  /api/engine-status          PVM/Rust/AI status
GET  /api/defense-events         defense log
GET  /api/xcm-events             XCM stream
GET  /api/dashboard-stats        metrics
GET  /api/events/stream          SSE real-time feed
```

## PVM Fallback Chain

1. SecurityOracle on-chain → PolkaVM precompile staticcall
2. PVM dev server (port 3003) → same Rust function via HTTP
3. Inline JS fallback → identical deterministic logic

All three produce the same score for the same input.
