#!/usr/bin/env bash
# build-pvm.sh — Build the Protego PVM module for PolkaVM deployment
#
# Usage:
#   ./build-pvm.sh          → Build for PolkaVM (riscv32emac-unknown-none-elf)
#   ./build-pvm.sh server   → Build local dev server
#   ./build-pvm.sh test     → Run unit tests

set -e

PVM_TARGET="riscv32emac-unknown-none-elf"
BINARY_NAME="protego_pvm.polkavm"

case "${1:-pvm}" in
  pvm)
    echo "🟣 Building PVM module for PolkaVM deployment..."
    echo "   Target: ${PVM_TARGET}"

    # Ensure target is installed
    rustup target add "${PVM_TARGET}" 2>/dev/null || true

    # Build the no_std RISC-V binary
    cargo build \
      --profile pvm \
      --features pvm \
      --target "${PVM_TARGET}" \
      --lib

    # The resulting .so is in target/${PVM_TARGET}/pvm/
    OUTPUT="target/${PVM_TARGET}/pvm/libprotego_pvm.so"

    if [ -f "${OUTPUT}" ]; then
      # Run polkavm-linker to produce final .polkavm bundle
      if command -v polkavm-linker &>/dev/null; then
        polkavm-linker "${OUTPUT}" -o "dist/${BINARY_NAME}"
        echo "✅  PVM binary: dist/${BINARY_NAME}"
        echo "   Deploy this to your Polkadot Hub node as a precompile."
      else
        cp "${OUTPUT}" "dist/${BINARY_NAME}.so"
        echo "✅  RISC-V binary: dist/${BINARY_NAME}.so"
        echo "⚠️  polkavm-linker not found. Install with:"
        echo "   cargo install polkavm-linker"
      fi
    else
      echo "❌  Build failed — check cargo output above."
      exit 1
    fi
    ;;

  server)
    echo "🖥️  Building local dev server..."
    cargo build --release --features server --bin protego-pvm-server
    echo "✅  Binary: target/release/protego-pvm-server"
    echo "   Run with: ./target/release/protego-pvm-server"
    ;;

  test)
    echo "🧪 Running PVM logic tests..."
    cargo test --lib
    ;;

  *)
    echo "Usage: $0 [pvm|server|test]"
    exit 1
    ;;
esac
