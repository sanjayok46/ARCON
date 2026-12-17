# Runs ARCON locally on Windows: http://localhost:8000
# Usage (PowerShell, in this folder):  powershell -ExecutionPolicy Bypass -File .\start.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Check { if ($LASTEXITCODE -ne 0) { throw "The previous step failed." } }

if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
    Write-Host "Created .env. Put your GROQ_API_KEY in it, save, then run this script again."
    notepad .env
    exit
}
if (-not (Test-Path .venv)) { python -m venv .venv; Check }
& .\.venv\Scripts\python.exe -m pip install -q -r requirements-dev.txt; Check
npm ci --prefix frontend; Check
npm run build --prefix frontend; Check
Write-Host "ARCON is starting at http://localhost:8000  (Ctrl+C to stop)"
& .\.venv\Scripts\python.exe -m uvicorn arcon.main:app --app-dir backend --host 127.0.0.1 --port 8000 --env-file .env
