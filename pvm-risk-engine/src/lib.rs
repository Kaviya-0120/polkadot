// ============================================================================
// protego-pvm-risk-engine  ·  src/lib.rs
//
// This is the PolkaVM security coprocessor for Protego.
//
// COMPILATION TARGETS:
//   • PolkaVM on-chain:   cargo build --profile pvm --features pvm
//                         --target riscv32emac-unknown-none-elf
//     Produces a RISC-V binary that PolkaVM executes inside the EVM call frame.
//     The Solidity SecurityOracle contract invokes this module via a PVM
//     precompile address (e.g. 0x0000...0801).
//
//   • Off-chain server:   cargo build --features server
//     Produces an Actix HTTP server that mirrors the on-chain logic for local
//     development when a real PolkaVM node is not available.
//
// POLKAVM INTERACTION MODEL:
//   Solidity → staticcall(PVM_PRECOMPILE, abi.encode(TxMetadata))
//            ← abi.decode(result) → (uint256 score, uint8 level, bytes32 ruleHash)
//
// The ABI encoding/decoding uses the same layout in both Solidity and here,
// so the contract and the PVM module are always in sync.
// ============================================================================

#![cfg_attr(feature = "pvm", no_std)]

// In no_std mode we pull in alloc for Vec/String
#[cfg(feature = "pvm")]
extern crate alloc;

#[cfg(feature = "pvm")]
use alloc::{string::String, vec::Vec};

#[cfg(not(feature = "pvm"))]
use std::{string::String, vec::Vec};

// ---------------------------------------------------------------------------
// Public ABI types (shared between Solidity and the PVM module)
// ---------------------------------------------------------------------------

/// Mirrors the Solidity struct:
///   struct TxMetadata {
///       address from;          // 20 bytes, zero-padded to 32
///       address to;            // 20 bytes
///       bytes4  methodSig;     // first 4 bytes of calldata
///       uint256 approvalAmount;
///       bool    isUnknownContract;
///       uint64  contractAgeHours;
///       bool    isVerified;
///       uint256 transferValueWei;
///       uint256 walletBalanceWei;
///       uint32  txCountLastHour;
///       bool    recipientFlagged;
///       uint32  gasPriceGwei;
///       uint32  avgGasPriceGwei;
///       bool    isXcmTransfer;
///       uint32  xcmCountLast10Min;
///       uint256 xcmValueUsd;    // scaled × 1e6
///   }
#[repr(C)]
#[derive(Debug, Clone)]
pub struct TxMetadata {
    pub method_sig: [u8; 4],
    pub approval_amount_hi: u128,   // upper 128 bits of uint256
    pub approval_amount_lo: u128,   // lower 128 bits of uint256
    pub is_unknown_contract: bool,
    pub contract_age_hours: u64,
    pub is_verified: bool,
    pub transfer_value_hi: u128,
    pub transfer_value_lo: u128,
    pub wallet_balance_hi: u128,
    pub wallet_balance_lo: u128,
    pub tx_count_last_hour: u32,
    pub recipient_flagged: bool,
    pub gas_price_gwei: u32,
    pub avg_gas_price_gwei: u32,
    pub is_xcm_transfer: bool,
    pub xcm_count_last_10min: u32,
    pub xcm_value_usd_scaled: u128, // ×1e6
}

/// Return value — mirrors the Solidity return tuple:
///   (uint256 score, uint8 level, bytes32 ruleHash, string memory explanation)
#[repr(C)]
#[derive(Debug, Clone)]
pub struct RiskResult {
    /// 0–100 scaled ×1e4 for precision (i.e. 9450 = score 94.50)
    pub score_scaled: u32,
    /// 0=SAFE  1=MEDIUM  2=HIGH  3=CRITICAL
    pub level: u8,
    /// keccak256-style fingerprint of which rules fired (XOR of rule IDs)
    pub rule_fingerprint: u32,
    pub rule_flags: u32,  // bitmask, one bit per rule (see RULE_* constants)
}

// ---------------------------------------------------------------------------
// Rule constants — each rule has a unique bit in the rule_flags bitmask.
// These are used by Solidity to decode which rules fired without string parsing.
// ---------------------------------------------------------------------------
pub const RULE_UNLIMITED_APPROVAL:  u32 = 1 << 0;  // 0x001
pub const RULE_MALICIOUS_SIG:       u32 = 1 << 1;  // 0x002
pub const RULE_UNKNOWN_CONTRACT:    u32 = 1 << 2;  // 0x004
pub const RULE_NEW_CONTRACT:        u32 = 1 << 3;  // 0x008
pub const RULE_UNVERIFIED_CONTRACT: u32 = 1 << 4;  // 0x010
pub const RULE_LARGE_TRANSFER:      u32 = 1 << 5;  // 0x020
pub const RULE_HIGH_VELOCITY:       u32 = 1 << 6;  // 0x040
pub const RULE_FLAGGED_RECIPIENT:   u32 = 1 << 7;  // 0x080
pub const RULE_GAS_ANOMALY:         u32 = 1 << 8;  // 0x100
pub const RULE_XCM_VELOCITY:        u32 = 1 << 9;  // 0x200
pub const RULE_XCM_LARGE_VALUE:     u32 = 1 << 10; // 0x400

// Known malicious 4-byte selectors
const DRAIN_SIGS: &[[u8; 4]] = &[
    [0x00, 0x00, 0x00, 0x00], // drain()
    [0x2e, 0x1a, 0x7d, 0x4d], // withdraw(uint256) — suspicious context
    [0x85, 0x38, 0x28, 0xb6], // withdrawAll()
    [0xd9, 0xca, 0xed, 0x12], // sweep(address,address)
];
const APPROVE_SIG: [u8; 4]       = [0x09, 0x5e, 0xa7, 0xb3]; // approve(address,uint256)
const MAX_UINT128: u128           = u128::MAX;

// ---------------------------------------------------------------------------
// Core risk evaluation — pure deterministic function
// This exact function runs inside PolkaVM on-chain AND in the HTTP server.
// ---------------------------------------------------------------------------
pub fn evaluate_risk(meta: &TxMetadata) -> RiskResult {
    let mut score: u32 = 0;
    let mut flags: u32 = 0;
    let mut fingerprint: u32 = 0;

    macro_rules! fire {
        ($rule:expr, $points:expr) => {{
            score += $points;
            flags |= $rule;
            fingerprint ^= $rule.wrapping_mul(0x9e3779b9);
        }};
    }

    // ── RULE 1: Unlimited ERC-20 Approval ──────────────────────────────────
    if meta.method_sig == APPROVE_SIG {
        // MaxUint256 == hi:MAX, lo:MAX
        if meta.approval_amount_hi == MAX_UINT128 && meta.approval_amount_lo == MAX_UINT128 {
            fire!(RULE_UNLIMITED_APPROVAL, 70);
        }
    }

    // ── RULE 2: Malicious Method Signature ─────────────────────────────────
    for sig in DRAIN_SIGS {
        if &meta.method_sig == sig {
            fire!(RULE_MALICIOUS_SIG, 50);
            break;
        }
    }

    // ── RULE 3: Unknown Contract ────────────────────────────────────────────
    if meta.is_unknown_contract {
        fire!(RULE_UNKNOWN_CONTRACT, 15);
    }

    // ── RULE 4: New Contract ────────────────────────────────────────────────
    if meta.contract_age_hours < 24 {
        fire!(RULE_NEW_CONTRACT, 25);
    } else if meta.contract_age_hours < 72 {
        fire!(RULE_NEW_CONTRACT, 15);
    }

    // ── RULE 5: Unverified Contract ─────────────────────────────────────────
    if !meta.is_verified {
        fire!(RULE_UNVERIFIED_CONTRACT, 10);
    }

    // ── RULE 6: Large Transfer (> 80% of balance) ──────────────────────────
    // Compare lo-128 bits; for typical amounts this is sufficient
    if meta.wallet_balance_lo > 0 {
        // transfer_ratio × 100 = (transfer_lo × 100) / balance_lo
        let ratio = meta.transfer_value_lo
            .saturating_mul(100)
            .checked_div(meta.wallet_balance_lo)
            .unwrap_or(0);
        if ratio > 80 {
            fire!(RULE_LARGE_TRANSFER, 40);
        } else if ratio > 50 {
            fire!(RULE_LARGE_TRANSFER, 20);
        }
    }

    // ── RULE 7: Transaction Velocity ───────────────────────────────────────
    if meta.tx_count_last_hour > 10 {
        fire!(RULE_HIGH_VELOCITY, 30);
    } else if meta.tx_count_last_hour > 5 {
        fire!(RULE_HIGH_VELOCITY, 15);
    }

    // ── RULE 8: Flagged Recipient ───────────────────────────────────────────
    if meta.recipient_flagged {
        fire!(RULE_FLAGGED_RECIPIENT, 50);
    }

    // ── RULE 9: Gas Price Anomaly ───────────────────────────────────────────
    if meta.avg_gas_price_gwei > 0 {
        let ratio = (meta.gas_price_gwei as u64 * 100) / meta.avg_gas_price_gwei as u64;
        if ratio > 300 {
            fire!(RULE_GAS_ANOMALY, 10);
        }
    }

    // ── RULE 10: XCM Velocity Attack ──────────────────────────────────────
    if meta.is_xcm_transfer {
        if meta.xcm_count_last_10min >= 6 {
            fire!(RULE_XCM_VELOCITY, 40);
        } else if meta.xcm_count_last_10min >= 3 {
            fire!(RULE_XCM_VELOCITY, 20);
        }

        // XCM value threshold: $100k = 100_000_000_000 (scaled ×1e6)
        if meta.xcm_value_usd_scaled > 100_000_000_000 {
            fire!(RULE_XCM_LARGE_VALUE, 30);
        } else if meta.xcm_value_usd_scaled > 10_000_000_000 {
            fire!(RULE_XCM_LARGE_VALUE, 15);
        }
    }

    // Cap at 100, scale ×100 for integer precision
    let capped = score.min(100);
    let score_scaled = capped * 100; // e.g. 94 → 9400

    let level = match capped {
        85..=100 => 3, // CRITICAL
        60..=84  => 2, // HIGH
        30..=59  => 1, // MEDIUM
        _        => 0, // SAFE/LOW
    };

    RiskResult { score_scaled, level, rule_fingerprint: fingerprint, rule_flags: flags }
}

// ---------------------------------------------------------------------------
// PolkaVM entry point
//
// When compiled with --features pvm for riscv32emac-unknown-none-elf, this
// becomes the exported symbol that PolkaVM calls.
//
// The ABI convention matches polkavm-linker expectations:
//   - Input:  pointer to ABI-encoded TxMetadata in linear memory
//   - Output: pointer to RiskResult written into output buffer
//   - Return: 0 on success, non-zero on error
// ---------------------------------------------------------------------------
#[cfg(feature = "pvm")]
#[no_mangle]
pub unsafe extern "C" fn pvm_evaluate_risk(
    input_ptr: *const u8,
    input_len: u32,
    output_ptr: *mut u8,
    _output_len: u32,
) -> u32 {
    if input_ptr.is_null() || output_ptr.is_null() {
        return 1;
    }
    let input = core::slice::from_raw_parts(input_ptr, input_len as usize);
    let meta = match decode_metadata(input) {
        Some(m) => m,
        None => return 2,
    };
    let result = evaluate_risk(&meta);
    let encoded = encode_result(&result);
    let out = core::slice::from_raw_parts_mut(output_ptr, encoded.len());
    out.copy_from_slice(&encoded);
    0
}

// ---------------------------------------------------------------------------
// Minimal ABI codec (no alloc in PVM mode)
//
// Layout of input buffer (each field = 32 bytes / 256-bit word, Solidity ABI):
//   word 0:  method_sig (bytes4, right-padded)
//   word 1:  approval_amount (uint256)
//   word 2:  flags packed: [isUnknown:bool][contractAge:uint64][isVerified:bool]
//   word 3:  transfer_value (uint256)
//   word 4:  wallet_balance (uint256)
//   word 5:  packed: [txCount:uint32][recipientFlagged:bool][gasPrice:uint32][avgGas:uint32]
//   word 6:  packed: [isXcm:bool][xcmCount:uint32][xcmValueUsdScaled:uint128]
// ---------------------------------------------------------------------------
fn read_u128_be(buf: &[u8], offset: usize) -> u128 {
    if offset + 16 > buf.len() { return 0; }
    let mut b = [0u8; 16];
    b.copy_from_slice(&buf[offset..offset + 16]);
    u128::from_be_bytes(b)
}

fn read_u32_be(buf: &[u8], offset: usize) -> u32 {
    if offset + 4 > buf.len() { return 0; }
    let mut b = [0u8; 4];
    b.copy_from_slice(&buf[offset..offset + 4]);
    u32::from_be_bytes(b)
}

fn read_u64_be(buf: &[u8], offset: usize) -> u64 {
    if offset + 8 > buf.len() { return 0; }
    let mut b = [0u8; 8];
    b.copy_from_slice(&buf[offset..offset + 8]);
    u64::from_be_bytes(b)
}

pub fn decode_metadata(buf: &[u8]) -> Option<TxMetadata> {
    if buf.len() < 224 { return None; } // 7 × 32 bytes minimum

    let mut sig = [0u8; 4];
    sig.copy_from_slice(&buf[0..4]);

    let approval_hi = read_u128_be(buf, 32);
    let approval_lo = read_u128_be(buf, 48);

    let is_unknown      = buf[95] != 0;
    let contract_age    = read_u64_be(buf, 96);
    let is_verified     = buf[111] != 0;

    let transfer_hi = read_u128_be(buf, 128);
    let transfer_lo = read_u128_be(buf, 144);

    let balance_hi  = read_u128_be(buf, 160);
    let balance_lo  = read_u128_be(buf, 176);

    let tx_count        = read_u32_be(buf, 192);
    let recipient_flag  = buf[199] != 0;
    let gas_price       = read_u32_be(buf, 200);
    let avg_gas         = read_u32_be(buf, 204);

    let is_xcm          = buf[223] != 0;
    let xcm_count       = if buf.len() >= 228 { read_u32_be(buf, 224) } else { 0 };
    let xcm_val         = if buf.len() >= 256 { read_u128_be(buf, 240) } else { 0 };

    Some(TxMetadata {
        method_sig: sig,
        approval_amount_hi: approval_hi,
        approval_amount_lo: approval_lo,
        is_unknown_contract: is_unknown,
        contract_age_hours: contract_age,
        is_verified,
        transfer_value_hi: transfer_hi,
        transfer_value_lo: transfer_lo,
        wallet_balance_hi: balance_hi,
        wallet_balance_lo: balance_lo,
        tx_count_last_hour: tx_count,
        recipient_flagged: recipient_flag,
        gas_price_gwei: gas_price,
        avg_gas_price_gwei: avg_gas,
        is_xcm_transfer: is_xcm,
        xcm_count_last_10min: xcm_count,
        xcm_value_usd_scaled: xcm_val,
    })
}

/// Encodes RiskResult as 4 × 32-byte ABI words (128 bytes total)
/// Matches the Solidity return type:
///   (uint256 scoreScaled, uint8 level, uint32 ruleFingerprint, uint32 ruleFlags)
pub fn encode_result(r: &RiskResult) -> Vec<u8> {
    let mut out = vec![0u8; 128];
    // word 0: score_scaled as uint256 (big-endian, last 4 bytes)
    out[28..32].copy_from_slice(&r.score_scaled.to_be_bytes());
    // word 1: level as uint8
    out[63] = r.level;
    // word 2: rule_fingerprint as uint32
    out[92..96].copy_from_slice(&r.rule_fingerprint.to_be_bytes());
    // word 3: rule_flags as uint32
    out[124..128].copy_from_slice(&r.rule_flags.to_be_bytes());
    out
}

// ---------------------------------------------------------------------------
// Unit tests (run with `cargo test`)
// ---------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    fn make_meta() -> TxMetadata {
        TxMetadata {
            method_sig: [0; 4],
            approval_amount_hi: 0, approval_amount_lo: 0,
            is_unknown_contract: false, contract_age_hours: 720, is_verified: true,
            transfer_value_hi: 0, transfer_value_lo: 0,
            wallet_balance_hi: 0, wallet_balance_lo: 100,
            tx_count_last_hour: 0, recipient_flagged: false,
            gas_price_gwei: 30, avg_gas_price_gwei: 30,
            is_xcm_transfer: false, xcm_count_last_10min: 0, xcm_value_usd_scaled: 0,
        }
    }

    #[test]
    fn test_safe_transaction() {
        let result = evaluate_risk(&make_meta());
        assert_eq!(result.level, 0, "Clean tx should be SAFE");
        assert_eq!(result.score_scaled, 0);
    }

    #[test]
    fn test_unlimited_approval() {
        let mut m = make_meta();
        m.method_sig = APPROVE_SIG;
        m.approval_amount_hi = MAX_UINT128;
        m.approval_amount_lo = MAX_UINT128;
        let r = evaluate_risk(&m);
        assert!(r.rule_flags & RULE_UNLIMITED_APPROVAL != 0);
        assert!(r.score_scaled >= 7000); // 70×100
        assert_eq!(r.level, 3); // CRITICAL
    }

    #[test]
    fn test_drain_signature() {
        let mut m = make_meta();
        m.method_sig = [0x85, 0x38, 0x28, 0xb6]; // withdrawAll
        let r = evaluate_risk(&m);
        assert!(r.rule_flags & RULE_MALICIOUS_SIG != 0);
    }

    #[test]
    fn test_xcm_velocity() {
        let mut m = make_meta();
        m.is_xcm_transfer = true;
        m.xcm_count_last_10min = 8;
        m.xcm_value_usd_scaled = 200_000_000_000; // $200k
        let r = evaluate_risk(&m);
        assert!(r.rule_flags & RULE_XCM_VELOCITY != 0);
        assert!(r.rule_flags & RULE_XCM_LARGE_VALUE != 0);
        assert_eq!(r.level, 3); // CRITICAL
    }

    #[test]
    fn test_score_cap() {
        let mut m = make_meta();
        m.method_sig = APPROVE_SIG;
        m.approval_amount_hi = MAX_UINT128;
        m.approval_amount_lo = MAX_UINT128;
        m.is_unknown_contract = true;
        m.contract_age_hours = 1;
        m.is_verified = false;
        m.recipient_flagged = true;
        m.tx_count_last_hour = 20;
        let r = evaluate_risk(&m);
        assert!(r.score_scaled <= 10000, "Score must not exceed 100 (10000 scaled)");
    }

    #[test]
    fn test_codec_roundtrip() {
        let mut buf = vec![0u8; 256];
        // Write approve sig
        buf[0..4].copy_from_slice(&APPROVE_SIG);
        // Write MaxUint256 approval
        buf[32..48].fill(0xFF);
        buf[48..64].fill(0xFF);
        let meta = decode_metadata(&buf).expect("Should decode");
        assert_eq!(meta.method_sig, APPROVE_SIG);
        assert_eq!(meta.approval_amount_hi, MAX_UINT128);
        let result = evaluate_risk(&meta);
        let encoded = encode_result(&result);
        assert_eq!(encoded.len(), 128);
    }
}
