#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Starting OmniCalc SymPy CAS + OCR backend on http://127.0.0.1:8000 ..."
(
  cd "$ROOT_DIR/backend"
  PYTHONPATH=. .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
) &
BACKEND_PID=$!

cleanup() {
  kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup EXIT

echo "Starting OmniCalc Vite frontend on http://localhost:5173 ..."
cd "$ROOT_DIR/frontend"
npm run dev
