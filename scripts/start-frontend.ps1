# Dote-anote - start the Vite frontend dev server (Windows / PowerShell)
$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\..\frontend"

if (-not (Test-Path "node_modules")) {
    Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
    npm install
}

Write-Host "Frontend on http://localhost:5173" -ForegroundColor Green
npm run dev
