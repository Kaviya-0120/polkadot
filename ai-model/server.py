"""
Protego AI Risk Model
Flask service exposing a ML-based transaction risk predictor.
Trained on synthetic data representing known Web3 attack patterns.
"""
from flask import Flask, request, jsonify
import numpy as np
import pickle
import os
import logging
from pathlib import Path

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)

# ── Feature Engineering ──────────────────────────────────────────────────────

FEATURE_NAMES = [
    "approval_ratio",          # approval_amount / max_uint (0–1)
    "is_unknown_contract",     # 0 or 1
    "contract_age_norm",       # 1 - min(age_hours/168, 1)  (newer=higher risk)
    "is_unverified",           # 0 or 1
    "transfer_balance_ratio",  # transfer_value / wallet_balance (capped at 1)
    "tx_velocity_norm",        # tx_count_last_hour / 20 (capped at 1)
    "recipient_flagged",       # 0 or 1
    "gas_anomaly_ratio",       # gas_price / avg_gas (capped at 5, then /5)
    "is_xcm",                  # 0 or 1
    "xcm_velocity_norm",       # xcm_count_10min / 10 (capped at 1)
    "xcm_value_norm",          # xcm_value_usd / 1_000_000 (capped at 1)
]

def extract_features(data: dict) -> np.ndarray:
    """Convert raw transaction data to ML feature vector."""
    approval_amount = data.get("approval_amount", 0)
    MAX_UINT = 2**256 - 1
    if isinstance(approval_amount, str):
        try:
            approval_amount = int(approval_amount.replace("0x",""), 16)
        except:
            approval_amount = 0
    approval_ratio = min(approval_amount / MAX_UINT, 1.0) if MAX_UINT > 0 else 0

    is_unknown = float(data.get("is_unknown_contract", False))
    age_hours = data.get("contract_age_hours", 720)
    contract_age_norm = 1.0 - min(age_hours / 168.0, 1.0)  # 1 week = 0, fresh = 1
    is_unverified = float(not data.get("is_verified_contract", True))

    transfer_val = data.get("transfer_value_eth", 0.0) or 0.0
    balance = data.get("wallet_balance_eth", 1.0) or 1.0
    transfer_ratio = min(transfer_val / balance, 1.0) if balance > 0 else 0.0

    tx_count = data.get("tx_count_last_hour", 0) or 0
    velocity_norm = min(tx_count / 20.0, 1.0)

    recipient_flagged = float(data.get("recipient_flagged", False))

    gas = data.get("gas_price_gwei", 30.0) or 30.0
    avg_gas = data.get("avg_gas_price_gwei", 30.0) or 30.0
    gas_ratio = min((gas / avg_gas) / 5.0, 1.0) if avg_gas > 0 else 0.0

    is_xcm = float(data.get("is_xcm_transfer", False))
    xcm_count = data.get("xcm_transfer_count_10min", 0) or 0
    xcm_velocity = min(xcm_count / 10.0, 1.0)
    xcm_value = data.get("xcm_value_usd", 0.0) or 0.0
    xcm_value_norm = min(xcm_value / 1_000_000.0, 1.0)

    return np.array([
        approval_ratio,
        is_unknown,
        contract_age_norm,
        is_unverified,
        transfer_ratio,
        velocity_norm,
        recipient_flagged,
        gas_ratio,
        is_xcm,
        xcm_velocity,
        xcm_value_norm,
    ], dtype=np.float32)


# ── Model: Gradient Boosting (GBT) ──────────────────────────────────────────

class ProtegoRiskModel:
    """
    Gradient-boosted decision tree for transaction risk classification.
    Trained on synthetic attack data representing 10+ Web3 exploit patterns.
    """

    def __init__(self):
        self.model = self._build_model()

    def _build_model(self):
        """Build and train the model on synthetic data."""
        try:
            from sklearn.ensemble import GradientBoostingClassifier
        except ImportError:
            logger.warning("scikit-learn not available — using rule-based fallback")
            return None

        # Generate synthetic training data representing attack patterns
        np.random.seed(42)
        X, y = [], []

        # Class 0: SAFE transactions (500 samples)
        for _ in range(500):
            X.append([
                np.random.uniform(0, 0.01),   # small approval
                np.random.choice([0, 1], p=[0.85, 0.15]),  # mostly known
                np.random.uniform(0, 0.3),     # older contract
                np.random.choice([0, 1], p=[0.9, 0.1]),
                np.random.uniform(0, 0.3),     # small transfer
                np.random.uniform(0, 0.2),     # low velocity
                0,                             # clean recipient
                np.random.uniform(0, 0.3),     # normal gas
                0,                             # no xcm
                0, 0
            ])
            y.append(0)  # SAFE

        # Class 1: MEDIUM risk (300 samples)
        for _ in range(300):
            X.append([
                np.random.uniform(0.01, 0.3),
                np.random.choice([0, 1], p=[0.5, 0.5]),
                np.random.uniform(0.2, 0.6),
                np.random.choice([0, 1], p=[0.5, 0.5]),
                np.random.uniform(0.2, 0.6),
                np.random.uniform(0.1, 0.4),
                0,
                np.random.uniform(0.1, 0.5),
                np.random.choice([0, 1], p=[0.7, 0.3]),
                np.random.uniform(0, 0.3),
                np.random.uniform(0, 0.2)
            ])
            y.append(1)  # MEDIUM

        # Class 2: HIGH risk (200 samples)
        for _ in range(200):
            X.append([
                np.random.uniform(0.5, 0.9),   # large approval
                np.random.choice([0, 1], p=[0.3, 0.7]),
                np.random.uniform(0.5, 0.9),   # new contract
                np.random.choice([0, 1], p=[0.3, 0.7]),
                np.random.uniform(0.4, 0.8),
                np.random.uniform(0.3, 0.7),
                np.random.choice([0, 1], p=[0.6, 0.4]),
                np.random.uniform(0.2, 0.7),
                np.random.choice([0, 1], p=[0.5, 0.5]),
                np.random.uniform(0.2, 0.6),
                np.random.uniform(0.1, 0.5)
            ])
            y.append(2)  # HIGH

        # Class 3: CRITICAL risk (150 samples)
        for _ in range(150):
            X.append([
                np.random.uniform(0.95, 1.0),  # unlimited approval
                1,                              # unknown contract
                np.random.uniform(0.7, 1.0),   # very new
                1,                              # unverified
                np.random.uniform(0.7, 1.0),   # large drain
                np.random.uniform(0.5, 1.0),   # high velocity
                np.random.choice([0, 1], p=[0.2, 0.8]),
                np.random.uniform(0.4, 1.0),
                np.random.choice([0, 1], p=[0.4, 0.6]),
                np.random.uniform(0.4, 1.0),
                np.random.uniform(0.3, 1.0)
            ])
            y.append(3)  # CRITICAL

        X = np.array(X)
        y = np.array(y)

        model = GradientBoostingClassifier(
            n_estimators=150,
            max_depth=4,
            learning_rate=0.1,
            random_state=42
        )
        model.fit(X, y)
        logger.info(f"Model trained on {len(X)} samples")
        return model

    def predict(self, features: np.ndarray) -> dict:
        """Return risk prediction for a feature vector."""
        if self.model is None:
            return self._rule_fallback(features)

        X = features.reshape(1, -1)
        proba = self.model.predict_proba(X)[0]
        predicted_class = int(np.argmax(proba))

        # Compute continuous risk score from class probabilities
        score = (proba[1] * 35 + proba[2] * 70 + proba[3] * 95)
        score = min(score, 100.0)

        levels = ["LOW", "MEDIUM", "HIGH", "CRITICAL"]
        return {
            "risk_score": float(score),
            "risk_level": levels[predicted_class],
            "class_probabilities": {
                "LOW": float(proba[0]),
                "MEDIUM": float(proba[1]),
                "HIGH": float(proba[2]),
                "CRITICAL": float(proba[3]),
            },
            "confidence": float(max(proba)),
            "model": "GradientBoostingClassifier",
        }

    def _rule_fallback(self, features: np.ndarray) -> dict:
        """Simple rule-based fallback when sklearn unavailable."""
        score = (
            features[0] * 70 +   # approval ratio
            features[1] * 15 +   # unknown contract
            features[2] * 20 +   # new contract
            features[3] * 10 +   # unverified
            features[4] * 40 +   # large transfer
            features[5] * 25 +   # velocity
            features[6] * 45 +   # flagged recipient
        0)
        score = min(score, 100.0)
        level = "CRITICAL" if score >= 85 else "HIGH" if score >= 60 else "MEDIUM" if score >= 30 else "LOW"
        return {"risk_score": float(score), "risk_level": level, "model": "fallback"}


# ── Initialize model ──────────────────────────────────────────────────────────
model = ProtegoRiskModel()


# ── Routes ────────────────────────────────────────────────────────────────────

@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "service": "protego-ai-model", "version": "1.0.0"})


@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json()
    if not data:
        return jsonify({"error": "No JSON body"}), 400

    try:
        features = extract_features(data)
        result = model.predict(features)

        return jsonify({
            "success": True,
            "features": {name: float(features[i]) for i, name in enumerate(FEATURE_NAMES)},
            **result
        })
    except Exception as e:
        logger.error(f"Prediction error: {e}")
        return jsonify({"error": str(e)}), 500


@app.route("/stats", methods=["GET"])
def stats():
    return jsonify({
        "model_type": "GradientBoostingClassifier",
        "feature_count": len(FEATURE_NAMES),
        "feature_names": FEATURE_NAMES,
        "risk_levels": ["LOW", "MEDIUM", "HIGH", "CRITICAL"],
        "training_samples": 1150,
        "status": "ready"
    })


if __name__ == "__main__":
    port = int(os.environ.get("AI_MODEL_PORT", 3002))
    logger.info(f"Protego AI Model starting on port {port}")
    app.run(host="0.0.0.0", port=port, debug=False)
