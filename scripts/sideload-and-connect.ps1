<#
.SYNOPSIS
    Sideloads SC Telemetry MFD onto one or more USB-connected Android tablets (Android 8.1.0+)
    and configures USB adb reverse tcp:2942 -> tcp:2942 on every connected tablet simultaneously.

.EXAMPLE
    .\scripts\sideload-and-connect.ps1
    .\scripts\sideload-and-connect.ps1 -SkipInstall
    .\scripts\sideload-and-connect.ps1 -Serial 520011775ab294f9
#>
param(
    [switch]$SkipInstall,
    [int]$Port = 2942,
    [string]$ApkPath = "",
    [string]$Serial = ""
)

$ErrorActionPreference = "Stop"

# Locate adb.exe
$adb = Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $adb) {
    $candidate = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
    if (Test-Path $candidate) {
        $adb = $candidate
    } else {
        Write-Error "adb.exe not found. Ensure Android SDK platform-tools is installed at $env:LOCALAPPDATA\Android\Sdk\platform-tools"
        exit 1
    }
}

Write-Host "Using ADB: $adb" -ForegroundColor Cyan
$devicesOut = & $adb devices
$devicesOut | ForEach-Object { Write-Host $_ }

$authorizedSerials = @()
$unauthorizedSerials = @()

foreach ($line in $devicesOut) {
    if ($line -match "^(\S+)\s+device$") {
        $authorizedSerials += $Matches[1]
    } elseif ($line -match "^(\S+)\s+unauthorized$") {
        $unauthorizedSerials += $Matches[1]
    }
}

if ($unauthorizedSerials.Count -gt 0) {
    Write-Host ""
    Write-Host ("Unauthorized tablet(s): {0}" -f ($unauthorizedSerials -join ", ")) -ForegroundColor Yellow
    Write-Host "Unlock those tablet(s) and tap 'Allow' on the USB debugging popup (check 'Always allow from this computer')." -ForegroundColor Yellow
}

if ($Serial) {
    if ($authorizedSerials -notcontains $Serial) {
        Write-Error "Requested serial '$Serial' is not in the authorized devices list."
        exit 1
    }
    $targetSerials = @($Serial)
} else {
    $targetSerials = $authorizedSerials
}

if ($targetSerials.Count -eq 0) {
    Write-Error "No authorized Android devices detected. Approve USB debugging on your tablet(s) and re-run."
    exit 1
}

if (-not $SkipInstall) {
    if (-not $ApkPath) {
        $debugApk = Join-Path $PSScriptRoot "..\app\build\outputs\apk\debug\app-debug.apk"
        $releaseApk = Join-Path $PSScriptRoot "..\app\build\outputs\apk\release\app-release-unsigned.apk"
        if (Test-Path $debugApk) {
            $ApkPath = $debugApk
        } elseif (Test-Path $releaseApk) {
            $ApkPath = $releaseApk
        } else {
            Write-Error "No built APK found. Run .\scripts\build-apk.ps1 first."
            exit 1
        }
    }
}

$failed = @()
foreach ($dev in $targetSerials) {
    Write-Host ""
    Write-Host "=== Configuring tablet: $dev ===" -ForegroundColor Cyan

    if (-not $SkipInstall) {
        Write-Host "Installing APK: $ApkPath" -ForegroundColor Green
        & $adb -s $dev install -r $ApkPath
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "adb install failed on $dev (exit code $LASTEXITCODE)."
            $failed += $dev
            continue
        }
    }

    Write-Host "Setting up USB adb reverse tcp:$Port -> tcp:$Port ..." -ForegroundColor Green
    & $adb -s $dev reverse "tcp:$Port" "tcp:$Port"
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "adb reverse failed on $dev (exit code $LASTEXITCODE)."
        $failed += $dev
        continue
    }
}

Write-Host ""
if ($failed.Count -gt 0) {
    Write-Warning ("Finished with errors on: {0}" -f ($failed -join ", "))
    exit 1
}

Write-Host ("Ready on {0} tablet(s)!" -f $targetSerials.Count) -ForegroundColor Yellow
Write-Host "On each tablet:"
Write-Host "  1. Open 'SC Telemetry MFD'"
Write-Host "  2. Tap CONNECT -> tap 'USB (127.0.0.1)' -> paste your Star Citizen Telemetry Passphrase"
Write-Host "  3. Put each tablet on a different MFD tab (e.g. FLIGHT, COMBAT, DECK, VITALS)!"
