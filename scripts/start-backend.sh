#!/usr/bin/env bash
# Dote-anote - start the FastAPI backend (Linux / macOS / Git Bash)
set -e
cd "$(dirname "$0")/../backend"

if [ ! -d .venv ]; then
  echo "Creating virtualenv..."
  python3 -m venv .venv
fi

# Git Bash on Windows uses Scripts/, POSIX uses bin/
if [ -f .venv/Scripts/activate ]; then
  source .venv/Scripts/activate
else
  source .venv/bin/activate
fi

python -m pip install --upgrade pip >/dev/null
pip install -r requirements.txt

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created backend/.env - edit it and set GEMINI_API_KEY before processing."
fi

echo "Backend on http://localhost:8000 (docs: /docs)"
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
