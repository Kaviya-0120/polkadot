# protego-pvm-risk-engine

The **PolkaVM security coprocessor** for Protego.

This Rust module implements the same deterministic risk-scoring logic in two modes:

| Mode | Target | Use |
|------|--------|-----|
| `--features pvm` | `riscv32emac-unknown-none-elf` | **On-chain PVM execution** inside Polkadot Hub EVM |
| `--features server` | native | Local development HTTP mirror |

---

## How the PVM Integration Works

```
User submits transaction
        │
        ▼
SecurityOracle.sol (Solidity)
        │
        │  staticcall(PVM_PRECOMPILE_ADDR, abi.encode(TxMetadata))
        │  ─────────────────────────────────────────────────────▶
        │                                    PolkaVM Runtime
        │                                    executes pvm_evaluate_risk()
        │                                    ◀─────────────────────────
        │  returns (scoreScaled, level, ruleFingerprint, ruleFlags)
        │
        ▼
RiskRegistry.updateRiskScore(wallet, score, evidenceHash)
        │
        ▼
DefenseExecutor.triggerDefense() if score >= 85
```

### Why this qualifies for the PVM Smart Contract Track

- The `evaluate_risk()` function is written in Rust with `no_std`
- It compiles to RISC-V bytecode (`riscv32emac-unknown-none-elf`)
- That bytecode is loaded as a PolkaVM module and callable from Solidity via precompile
- The Solidity contract (`SecurityOracle.sol`) calls the PVM module using `staticcall`
- The risk score is computed **inside the EVM call frame** by Rust — not off-chain

---

## Build Commands

```bash
# Run unit tests (no blockchain needed)
./build-pvm.sh test

# Build PVM binary for deployment
./build-pvm.sh pvm

# Build local dev server (port 3003)
./build-pvm.sh server
```

---

## API (dev server mode)

```
POST /pvm/evaluate
GET  /pvm/health
GET  /pvm/rules
```

### Example request

```json
POST /pvm/evaluate
{
  "method_sig": "0x095ea7b3",
  "approval_amount": "MAX",
  "is_unknown_contract": true,
  "contract_age_hours": 6,
  "is_verified": false
}
```

### Example response

```json
{
  "score": 95.0,
  "level": 3,
  "level_name": "CRITICAL",
  "rule_flags": 31,
  "rules_fired": [
    { "name": "UNLIMITED_APPROVAL", "bit": 1, "contribution": 70 },
    { "name": "UNKNOWN_CONTRACT",   "bit": 4, "contribution": 15 },
    { "name": "NEW_CONTRACT",       "bit": 8, "contribution": 25 }
  ],
  "abi_hex": "0x000000...00002518...",
  "engine": "protego-pvm-rust/1.0.0"
}
```

---

## PVM ABI Layout

The Solidity `SecurityOracle` contract encodes `TxMetadata` as a 7-word (224-byte) ABI struct and passes it to the PVM precompile. The module returns a 4-word (128-byte) result.

See `src/lib.rs` — `decode_metadata()` and `encode_result()` for the exact byte layout.
