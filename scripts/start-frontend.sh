#!/usr/bin/env bash
# Dote-anote - start the Vite frontend dev server (Linux / macOS / Git Bash)
set -e
cd "$(dirname "$0")/../frontend"

if [ ! -d node_modules ]; then
  echo "Installing npm dependencies..."
  npm install
fi

echo "Frontend on http://localhost:5173"
npm run dev
