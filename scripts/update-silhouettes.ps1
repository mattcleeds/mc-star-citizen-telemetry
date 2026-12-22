<#
.SYNOPSIS
    Refreshes offline top-down Star Citizen ship silhouettes from Smiffleblurf/sc-fleet-atlas.
    Assets are derived from public RSI Holoviewer 3D models for non-commercial fan use under
    CIG's Fan Site Guidelines.
#>
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$assetsDir = Join-Path $root "app\src\main\assets"
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null

$tmpModels = Join-Path $env:TEMP "sc_holoviewer_models.json"
$silhouettesPath = Join-Path $assetsDir "ship_silhouettes.json"
$indexPath = Join-Path $assetsDir "ship_silhouette_index.json"

Write-Host "Downloading holoviewer-models.json & ship-silhouettes.json from Smiffleblurf/sc-fleet-atlas..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Smiffleblurf/sc-fleet-atlas/main/catalog/holoviewer-models.json" -OutFile $tmpModels
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/Smiffleblurf/sc-fleet-atlas/main/assets/ship-silhouettes.json" -OutFile $silhouettesPath

$models = (Get-Content -Raw $tmpModels | ConvertFrom-Json).models
$imgs = (Get-Content -Raw $silhouettesPath | ConvertFrom-Json).images
$sha = [System.Security.Cryptography.SHA256]::Create()
$entries = @()

foreach ($m in $models) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($m.url)
    $hex = ([System.BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLower().Substring(0, 20)
    if ($imgs.PSObject.Properties.Name -contains $hex) {
        $entries += [ordered]@{ name = $m.name; key = $hex }
    }
}

$indexObj = [ordered]@{
    schema_version = 1
    source = "Smiffleblurf/sc-fleet-atlas (RSI Holoviewer non-commercial fan assets)"
    entries = $entries
}
$indexObj | ConvertTo-Json -Depth 4 -Compress | Set-Content -Encoding UTF8 $indexPath
Remove-Item -Force $tmpModels -ErrorAction SilentlyContinue

Write-Host "Updated $($entries.Count) ship silhouette mappings in $indexPath."
