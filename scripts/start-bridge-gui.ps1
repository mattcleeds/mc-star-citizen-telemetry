<#
.SYNOPSIS
    Starts the SC Telemetry MFD Bridge and opens the frameless Bridge Control Center GUI
    (Connection, QR Code, USB Tablet Sync, and Visual Controls Editor).

.EXAMPLE
    .\scripts\start-bridge-gui.ps1
    .\scripts\start-bridge-gui.ps1 -Demo
    .\scripts\start-bridge-gui.ps1 -AlsoConnectUsb
#>
param(
    [int]$Port = 8080,
    [switch]$Demo,
    [switch]$AlsoConnectUsb
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BridgeDir = Join-Path $RepoRoot "web-bridge"

$node = Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $node) {
    Write-Error "Node.js is not installed or not in PATH. Install Node.js LTS from https://nodejs.org/ and re-run."
    exit 1
}

if (-not (Test-Path (Join-Path $BridgeDir "node_modules"))) {
    Write-Host "Installing web-bridge dependencies (first run only)..." -ForegroundColor Cyan
    & npm --prefix $BridgeDir install
    if ($LASTEXITCODE -ne 0) {
        Write-Error "npm install failed."
        exit 1
    }
}

if ($AlsoConnectUsb) {
    Write-Host "Checking USB Android tablets (updating app if needed + adb reverse)..." -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot "sideload-and-connect.ps1") -UpdateIfOutdated -AllowNoDevices
}

$argsList = @((Join-Path $BridgeDir "launch-gui.js"), "--port", "$Port")
if ($Demo) { $argsList += "--demo" }

& $node @argsList
