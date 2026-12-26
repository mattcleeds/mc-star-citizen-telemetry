<#
.SYNOPSIS
    Starts the SC Telemetry MFD Web Bridge on this gaming PC so iPads, phones,
    and other devices can open the full-screen browser / PWA dashboard over Wi-Fi,
    while Android tablets continue using the native USB app untouched.

.EXAMPLE
    .\scripts\start-web-bridge.ps1
    .\scripts\start-web-bridge.ps1 -Port 8080 -Demo
    .\scripts\start-web-bridge.ps1 -Port 8080 -Passphrase "your-sc-passphrase"
#>
param(
    [int]$Port = 8080,
    [string]$ScHost = "",
    [int]$ScPort = 0,
    [string]$Passphrase = "",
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

$argsList = @((Join-Path $BridgeDir "server.js"), "--port", "$Port")
if ($ScHost) { $argsList += @("--sc-host", $ScHost) }
if ($ScPort -gt 0) { $argsList += @("--sc-port", "$ScPort") }
if ($Passphrase) { $argsList += @("--passphrase", $Passphrase) }
if ($Demo) { $argsList += "--demo" }

& $node @argsList
