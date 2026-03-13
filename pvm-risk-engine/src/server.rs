// ============================================================================
// protego-pvm-risk-engine  ·  src/server.rs
//
// HTTP server that exposes the same evaluate_risk() function used by the
// PolkaVM module. Useful for local development when a PVM node is unavailable.
//
// Endpoints:
//   POST /pvm/evaluate     → evaluate a transaction (mirrors on-chain call)
//   GET  /pvm/health       → service status + build info
//   GET  /pvm/rules        → list all rules and their bitmask constants
//   POST /pvm/encode-input → encode TxMetadata to PVM ABI bytes (for testing)
//   POST /pvm/decode-input → decode PVM ABI bytes back to TxMetadata
// ============================================================================

use actix_web::{web, App, HttpServer, HttpResponse};
use serde::{Deserialize, Serialize};
use protego_pvm::{
    evaluate_risk, encode_result, TxMetadata,
    RULE_UNLIMITED_APPROVAL, RULE_MALICIOUS_SIG, RULE_UNKNOWN_CONTRACT,
    RULE_NEW_CONTRACT, RULE_UNVERIFIED_CONTRACT, RULE_LARGE_TRANSFER,
    RULE_HIGH_VELOCITY, RULE_FLAGGED_RECIPIENT, RULE_GAS_ANOMALY,
    RULE_XCM_VELOCITY, RULE_XCM_LARGE_VALUE,
};

// ── Request/Response types (JSON-friendly wrappers) ─────────────────────────

#[derive(Debug, Deserialize)]
struct EvalRequest {
    method_sig: Option<String>,   // hex "0x095ea7b3"
    approval_amount: Option<String>,  // decimal or "MAX"
    is_unknown_contract: Option<bool>,
    contract_age_hours: Option<u64>,
    is_verified: Option<bool>,
    transfer_value_wei: Option<String>,
    wallet_balance_wei: Option<String>,
    tx_count_last_hour: Option<u32>,
    recipient_flagged: Option<bool>,
    gas_price_gwei: Option<u32>,
    avg_gas_price_gwei: Option<u32>,
    is_xcm_transfer: Option<bool>,
    xcm_count_last_10min: Option<u32>,
    xcm_value_usd: Option<f64>,
}

#[derive(Debug, Serialize)]
struct EvalResponse {
    score: f64,                  // 0–100 float
    score_scaled: u32,           // 0–10000 integer (÷100 for float)
    level: u8,                   // 0–3
    level_name: &'static str,
    rule_flags: u32,
    rule_fingerprint: u32,
    rules_fired: Vec<RuleFired>,
    abi_hex: String,             // hex-encoded ABI output (what Solidity receives)
    engine: &'static str,
}

#[derive(Debug, Serialize)]
struct RuleFired {
    name: &'static str,
    bit: u32,
    contribution: u32,
}

fn parse_method_sig(s: &str) -> [u8; 4] {
    let clean = s.trim_start_matches("0x");
    if clean.len() >= 8 {
        let b = hex::decode(&clean[..8]).unwrap_or_default();
        if b.len() == 4 { return [b[0], b[1], b[2], b[3]]; }
    }
    [0u8; 4]
}

fn parse_u128_pair(s: &str) -> (u128, u128) {
    if s.eq_ignore_ascii_case("max") || s.eq_ignore_ascii_case("maxuint256") {
        return (u128::MAX, u128::MAX);
    }
    // Try parsing as decimal u128 (fits in lo word for typical values)
    if let Ok(v) = s.parse::<u128>() { return (0, v); }
    // Try hex
    let clean = s.trim_start_matches("0x");
    if let Ok(b) = hex::decode(clean) {
        let mut full = [0u8; 32];
        let start = 32usize.saturating_sub(b.len());
        full[start..].copy_from_slice(&b[..b.len().min(32)]);
        let hi = u128::from_be_bytes(full[0..16].try_into().unwrap_or([0;16]));
        let lo = u128::from_be_bytes(full[16..32].try_into().unwrap_or([0;16]));
        return (hi, lo);
    }
    (0, 0)
}

fn build_metadata(req: &EvalRequest) -> TxMetadata {
    let method_sig = req.method_sig.as_deref()
        .map(parse_method_sig).unwrap_or([0u8; 4]);

    let (app_hi, app_lo) = req.approval_amount.as_deref()
        .map(parse_u128_pair).unwrap_or((0, 0));

    let (tv_hi, tv_lo) = req.transfer_value_wei.as_deref()
        .map(parse_u128_pair).unwrap_or((0, 0));

    let (wb_hi, wb_lo) = req.wallet_balance_wei.as_deref()
        .map(|s| parse_u128_pair(s)).unwrap_or((0, 1_000_000_000_000_000_000)); // 1 ETH default

    let xcm_val_scaled = req.xcm_value_usd
        .map(|v| (v * 1_000_000.0) as u128).unwrap_or(0);

    TxMetadata {
        method_sig,
        approval_amount_hi: app_hi,
        approval_amount_lo: app_lo,
        is_unknown_contract: req.is_unknown_contract.unwrap_or(false),
        contract_age_hours: req.contract_age_hours.unwrap_or(720),
        is_verified: req.is_verified.unwrap_or(true),
        transfer_value_hi: tv_hi,
        transfer_value_lo: tv_lo,
        wallet_balance_hi: wb_hi,
        wallet_balance_lo: wb_lo,
        tx_count_last_hour: req.tx_count_last_hour.unwrap_or(0),
        recipient_flagged: req.recipient_flagged.unwrap_or(false),
        gas_price_gwei: req.gas_price_gwei.unwrap_or(30),
        avg_gas_price_gwei: req.avg_gas_price_gwei.unwrap_or(30),
        is_xcm_transfer: req.is_xcm_transfer.unwrap_or(false),
        xcm_count_last_10min: req.xcm_count_last_10min.unwrap_or(0),
        xcm_value_usd_scaled: xcm_val_scaled,
    }
}

const RULE_TABLE: &[(&str, u32, u32)] = &[
    ("UNLIMITED_APPROVAL",  RULE_UNLIMITED_APPROVAL,  70),
    ("MALICIOUS_SIGNATURE", RULE_MALICIOUS_SIG,        50),
    ("UNKNOWN_CONTRACT",    RULE_UNKNOWN_CONTRACT,     15),
    ("NEW_CONTRACT",        RULE_NEW_CONTRACT,         25),
    ("UNVERIFIED_CONTRACT", RULE_UNVERIFIED_CONTRACT,  10),
    ("LARGE_TRANSFER",      RULE_LARGE_TRANSFER,       40),
    ("HIGH_VELOCITY",       RULE_HIGH_VELOCITY,        30),
    ("FLAGGED_RECIPIENT",   RULE_FLAGGED_RECIPIENT,    50),
    ("GAS_ANOMALY",         RULE_GAS_ANOMALY,          10),
    ("XCM_VELOCITY",        RULE_XCM_VELOCITY,         40),
    ("XCM_LARGE_VALUE",     RULE_XCM_LARGE_VALUE,      30),
];

const LEVEL_NAMES: [&str; 4] = ["SAFE", "MEDIUM", "HIGH", "CRITICAL"];

async fn pvm_evaluate(body: web::Json<EvalRequest>) -> HttpResponse {
    let meta = build_metadata(&body);
    let result = evaluate_risk(&meta);
    let encoded = encode_result(&result);

    let rules_fired: Vec<RuleFired> = RULE_TABLE.iter()
        .filter(|(_, bit, _)| result.rule_flags & bit != 0)
        .map(|(name, bit, contrib)| RuleFired { name, bit: *bit, contribution: *contrib })
        .collect();

    HttpResponse::Ok().json(EvalResponse {
        score: result.score_scaled as f64 / 100.0,
        score_scaled: result.score_scaled,
        level: result.level,
        level_name: LEVEL_NAMES[result.level as usize],
        rule_flags: result.rule_flags,
        rule_fingerprint: result.rule_fingerprint,
        rules_fired,
        abi_hex: format!("0x{}", hex::encode(&encoded)),
        engine: "protego-pvm-rust/1.0.0",
    })
}

async fn pvm_health() -> HttpResponse {
    HttpResponse::Ok().json(serde_json::json!({
        "status": "ok",
        "service": "protego-pvm-risk-engine",
        "version": "1.0.0",
        "engine": "PolkaVM RISC-V (RISCV32EMAC) emulation",
        "pvm_target": "riscv32emac-unknown-none-elf",
        "rule_count": RULE_TABLE.len(),
        "mode": "local-dev (mirrors on-chain PVM execution)"
    }))
}

async fn pvm_rules() -> HttpResponse {
    let rules: Vec<_> = RULE_TABLE.iter().map(|(name, bit, contrib)| {
        serde_json::json!({
            "name": name,
            "bit": bit,
            "hex": format!("0x{:04X}", bit),
            "max_contribution": contrib
        })
    }).collect();
    HttpResponse::Ok().json(serde_json::json!({ "rules": rules }))
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    env_logger::init_from_env(env_logger::Env::default().default_filter_or("info"));
    let port = std::env::var("PVM_ENGINE_PORT").unwrap_or("3003".to_string());
    let addr = format!("0.0.0.0:{}", port);
    log::info!("🟣 Protego PVM Risk Engine (dev server) on {addr}");
    log::info!("   Mirrors on-chain execution of pvm_evaluate_risk()");

    HttpServer::new(|| {
        App::new()
            .route("/pvm/health",   web::get().to(pvm_health))
            .route("/pvm/evaluate", web::post().to(pvm_evaluate))
            .route("/pvm/rules",    web::get().to(pvm_rules))
    })
    .bind(&addr)?
    .run()
    .await
}
