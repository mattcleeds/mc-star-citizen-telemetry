<#
.SYNOPSIS
    Exports all live triggerable actions from Star Citizen (ListTriggerableActions)
    and builds a per-situation Markdown cherry-pick checklist in controls-export\.

.EXAMPLE
    .\scripts\export-live-controls.ps1
    .\scripts\export-live-controls.ps1 -Passphrase "your-sc-passphrase"
    .\scripts\export-live-controls.ps1 -Demo
#>
param(
    [string]$ScHost = "",
    [int]$ScPort = 0,
    [string]$Passphrase = "",
    [string]$OutDir = "",
    [switch]$Demo
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BridgeDir = Join-Path $RepoRoot "web-bridge"

$node = Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $node) {
    Write-Error "Node.js is not installed or not in PATH."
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

$argsList = @((Join-Path $BridgeDir "export-controls.js"))
if ($ScHost) { $argsList += @("--sc-host", $ScHost) }
if ($ScPort -gt 0) { $argsList += @("--sc-port", "$ScPort") }
if ($Passphrase) { $argsList += @("--passphrase", $Passphrase) }
if ($OutDir) { $argsList += @("--out-dir", $OutDir) }
if ($Demo) { $argsList += "--demo" }

& $node @argsList
exit $LASTEXITCODE
