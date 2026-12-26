<#
.SYNOPSIS
    Sideloads or updates SC Telemetry MFD onto one or more USB-connected Android tablets (Android 8.1.0+)
    and configures USB adb reverse tcp:2942 -> tcp:2942 on every connected tablet simultaneously.

.EXAMPLE
    .\scripts\sideload-and-connect.ps1
    .\scripts\sideload-and-connect.ps1 -UpdateIfOutdated -AllowNoDevices
    .\scripts\sideload-and-connect.ps1 -SkipInstall
    .\scripts\sideload-and-connect.ps1 -Serial 520011775ab294f9
#>
param(
    [switch]$SkipInstall,
    [switch]$SkipBuild,
    [switch]$UpdateIfOutdated,
    [switch]$AllowNoDevices,
    [int]$Port = 2942,
    [string]$ApkPath = "",
    [string]$Serial = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PackageId = "com.sctelemetry.mfd"

function Get-ExpectedAppVersion {
    param([string]$RootDir)

    $major = 1
    $minor = 0
    $patch = 1
    $patchOffset = 0
    $verFile = Join-Path $RootDir "version.json"
    if (Test-Path $verFile) {
        try {
            $parsed = Get-Content -Path $verFile -Raw | ConvertFrom-Json
            if ($null -ne $parsed.major) { $major = [int]$parsed.major }
            if ($null -ne $parsed.minor) { $minor = [int]$parsed.minor }
            if ($null -ne $parsed.patch) { $patch = [int]$parsed.patch }
            if ($null -ne $parsed.patchOffset) { $patchOffset = [int]$parsed.patchOffset }
        } catch {}
    }

    $git = Get-Command git -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
    if ($git) {
        try {
            $isShallow = (& $git -C $RootDir rev-parse --is-shallow-repository 2>$null | Out-String).Trim()
            if ($LASTEXITCODE -eq 0 -and $isShallow -eq "false") {
                $countStr = (& $git -C $RootDir rev-list --first-parent --count HEAD 2>$null | Out-String).Trim()
                $countVal = 0
                if ($LASTEXITCODE -eq 0 -and [int]::TryParse($countStr, [ref]$countVal) -and $countVal -gt 0) {
                    $patch = [Math]::Max(0, $countVal + $patchOffset)
                }
            }
        } catch {}
    }

    return @{
        VersionCode = [Math]::Max(1, ($major * 10000 + $minor * 100 + $patch))
        VersionName = "$major.$minor.$patch"
    }
}

function Get-ApkMetadataVersion {
    param([string]$MetadataPath)

    if (-not (Test-Path $MetadataPath)) { return $null }
    try {
        $meta = Get-Content -Path $MetadataPath -Raw | ConvertFrom-Json
        if ($meta.elements -and $meta.elements.Count -gt 0) {
            return @{
                VersionCode = [int]$meta.elements[0].versionCode
                VersionName = [string]$meta.elements[0].versionName
            }
        }
    } catch {}
    return $null
}

function Test-ApkNeedsRebuild {
    param(
        [string]$RootDir,
        [string]$DebugApkPath,
        [string]$MetadataPath,
        [hashtable]$ExpectedVersion
    )

    if (-not (Test-Path $DebugApkPath)) { return $true }
    $meta = Get-ApkMetadataVersion -MetadataPath $MetadataPath
    if (-not $meta) { return $true }
    if ($meta.VersionCode -ne $ExpectedVersion.VersionCode -or $meta.VersionName -ne $ExpectedVersion.VersionName) {
        return $true
    }

    $apkTime = (Get-Item $DebugApkPath).LastWriteTimeUtc
    $watchFiles = @(
        (Join-Path $RootDir "version.json"),
        (Join-Path $RootDir "app\build.gradle.kts")
    )
    foreach ($wf in $watchFiles) {
        if ((Test-Path $wf) -and (Get-Item $wf).LastWriteTimeUtc -gt $apkTime) {
            return $true
        }
    }

    $srcDir = Join-Path $RootDir "app\src\main"
    if (Test-Path $srcDir) {
        $newer = Get-ChildItem -Path $srcDir -Recurse -File | Where-Object { $_.LastWriteTimeUtc -gt $apkTime } | Select-Object -First 1
        if ($newer) { return $true }
    }

    return $false
}

function Get-InstalledTabletVersion {
    param(
        [string]$AdbExe,
        [string]$DeviceSerial,
        [string]$PkgName
    )

    $out = (& $AdbExe -s $DeviceSerial shell dumpsys package $PkgName 2>$null) -join "`n"
    if ($out -match "versionCode=(\d+)") {
        $code = [int]$Matches[1]
        $name = ""
        if ($out -match "versionName=([^\s\r\n]+)") {
            $name = $Matches[1]
        }
        return @{
            Installed   = $true
            VersionCode = $code
            VersionName = $name
        }
    }
    return @{
        Installed   = $false
        VersionCode = -1
        VersionName = ""
    }
}

# Locate adb.exe
$adb = Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $adb) {
    $candidate = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"
    if (Test-Path $candidate) {
        $adb = $candidate
    } else {
        if ($AllowNoDevices) {
            Write-Warning "adb.exe not found; skipping USB Android tablet setup."
            exit 0
        }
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
        if ($AllowNoDevices) {
            Write-Warning "Requested serial '$Serial' is not connected; skipping USB tablet setup."
            exit 0
        }
        Write-Error "Requested serial '$Serial' is not in the authorized devices list."
        exit 1
    }
    $targetSerials = @($Serial)
} else {
    $targetSerials = $authorizedSerials
}

if ($targetSerials.Count -eq 0) {
    if ($AllowNoDevices) {
        Write-Host "No authorized USB Android tablets detected; continuing without USB setup." -ForegroundColor Yellow
        exit 0
    }
    Write-Error "No authorized Android devices detected. Approve USB debugging on your tablet(s) and re-run."
    exit 1
}

$apkRebuilt = $false
$apkMeta = $null

if (-not $SkipInstall) {
    if (-not $ApkPath) {
        $debugApk = Join-Path $RepoRoot "app\build\outputs\apk\debug\app-debug.apk"
        $debugMeta = Join-Path $RepoRoot "app\build\outputs\apk\debug\output-metadata.json"
        $releaseApk = Join-Path $RepoRoot "app\build\outputs\apk\release\app-release-unsigned.apk"
        $expectedVersion = Get-ExpectedAppVersion -RootDir $RepoRoot

        if (-not $SkipBuild) {
            if (Test-ApkNeedsRebuild -RootDir $RepoRoot -DebugApkPath $debugApk -MetadataPath $debugMeta -ExpectedVersion $expectedVersion) {
                Write-Host ("Building updated Android APK (v{0})..." -f $expectedVersion.VersionName) -ForegroundColor Cyan
                Push-Location $RepoRoot
                try {
                    & .\gradlew.bat assembleDebug
                    if ($LASTEXITCODE -ne 0) {
                        Write-Error "Gradle assembleDebug failed (exit code $LASTEXITCODE)."
                        exit 1
                    }
                    $apkRebuilt = $true
                } finally {
                    Pop-Location
                }
            }
        }

        if (Test-Path $debugApk) {
            $ApkPath = $debugApk
            $apkMeta = Get-ApkMetadataVersion -MetadataPath $debugMeta
        } elseif (Test-Path $releaseApk) {
            $ApkPath = $releaseApk
        } else {
            Write-Error "No built APK found. Run .\scripts\build-apk.ps1 first."
            exit 1
        }
    }
}

$failed = @()

# Locate latest saved controls-layout.json (installed %APPDATA% or local web-bridge) to sync automatically
$layoutCandidates = @(
    (Join-Path $env:APPDATA "SC Telemetry MFD\controls-layout.json"),
    (Join-Path $RepoRoot "web-bridge\controls-layout.json")
) | Where-Object { $_ -and (Test-Path $_) }
$layoutFileToSync = $null
if ($layoutCandidates.Count -gt 0) {
    $layoutFileToSync = ($layoutCandidates | ForEach-Object { Get-Item $_ } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).FullName
}

foreach ($dev in $targetSerials) {
    Write-Host ""
    Write-Host "=== Configuring tablet: $dev ===" -ForegroundColor Cyan

    if (-not $SkipInstall) {
        $installed = Get-InstalledTabletVersion -AdbExe $adb -DeviceSerial $dev -PkgName $PackageId
        $shouldInstall = $true

        if ($UpdateIfOutdated -and -not $apkRebuilt -and $installed.Installed -and $apkMeta) {
            if ($installed.VersionCode -eq $apkMeta.VersionCode -and $installed.VersionName -eq $apkMeta.VersionName) {
                $shouldInstall = $false
                Write-Host ("SC Telemetry MFD v{0} is already up to date on {1}." -f $installed.VersionName, $dev) -ForegroundColor Green
            }
        }

        if ($shouldInstall) {
            $targetVerLabel = if ($apkMeta) { "v$($apkMeta.VersionName)" } else { (Split-Path -Leaf $ApkPath) }
            if ($installed.Installed -and $installed.VersionName) {
                Write-Host ("Updating SC Telemetry MFD on {0} (v{1} -> {2})..." -f $dev, $installed.VersionName, $targetVerLabel) -ForegroundColor Green
            } else {
                Write-Host ("Installing SC Telemetry MFD ({0}) on {1}..." -f $targetVerLabel, $dev) -ForegroundColor Green
            }
            & $adb -s $dev install -r -d $ApkPath
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "adb install failed on $dev (exit code $LASTEXITCODE). If signing keys differ, run 'adb -s $dev uninstall $PackageId' once and retry."
                $failed += $dev
                continue
            }
        }
    }

    Write-Host "Setting up USB adb reverse tcp:$Port -> tcp:$Port ..." -ForegroundColor Green
    & $adb -s $dev reverse "tcp:$Port" "tcp:$Port"
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "adb reverse failed on $dev (exit code $LASTEXITCODE)."
        $failed += $dev
        continue
    }

    if ($layoutFileToSync) {
        Write-Host "Syncing custom controls layout to $dev ..." -ForegroundColor Green
        & $adb -s $dev shell "mkdir -p /sdcard/Android/data/$PackageId/files" | Out-Null
        & $adb -s $dev push $layoutFileToSync "/sdcard/Android/data/$PackageId/files/controls-layout.json" | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Could not push controls-layout.json to $dev (exit code $LASTEXITCODE)."
        }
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
