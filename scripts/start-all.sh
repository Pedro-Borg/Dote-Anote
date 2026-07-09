#!/usr/bin/env bash
# Dote-anote - start backend + frontend together (Linux / macOS / Git Bash).
# Ctrl+C stops both.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"

bash "$DIR/start-backend.sh" &
BACK=$!
bash "$DIR/start-frontend.sh" &
FRONT=$!

echo "Backend  -> http://localhost:8000  (pid $BACK)"
echo "Frontend -> http://localhost:5173  (pid $FRONT)"

trap "echo; echo 'Stopping...'; kill $BACK $FRONT 2>/dev/null" EXIT INT TERM
wait
