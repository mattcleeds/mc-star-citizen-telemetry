<#
.SYNOPSIS
    Stages a self-contained SC Telemetry MFD Bridge bundle (with official OpenJS-signed node.exe,
    bundled proto/assets, production node_modules, and optional ADB platform-tools) and compiles
    the per-user Inno Setup Windows installer.

.EXAMPLE
    .\scripts\build-installer.ps1
    .\scripts\build-installer.ps1 -StageOnly
#>
param(
    [switch]$StageOnly,
    [switch]$RequireInno,
    [switch]$IncludeAdb = $true
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BridgeDir = Join-Path $RepoRoot "web-bridge"
$InstallerDir = Join-Path $RepoRoot "installer"
$DistDir = Join-Path $InstallerDir "dist"
$StageDir = Join-Path $DistDir "stage"

# 1. Locate official node.exe
$nodeExe = Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $nodeExe -or -not (Test-Path $nodeExe)) {
    Write-Error "Node.js not found in PATH. Install official Node.js LTS from https://nodejs.org/ first."
    exit 1
}

# 2. Resolve unified version (matching version.json + git commit count) — independent of current working directory
$versionModulePath = (Join-Path $BridgeDir "lib\version.js") -replace '\\', '/'
$repoRootJs = $RepoRoot -replace '\\', '/'
$verJson = & $nodeExe -e "console.log(JSON.stringify(require('$versionModulePath').resolveAppVersion('$repoRootJs')))"
if ($LASTEXITCODE -ne 0 -or -not $verJson) {
    Write-Error "Failed to resolve application version from $versionModulePath"
    exit 1
}
$verInfo = $verJson | ConvertFrom-Json
$appVersion = [string]$verInfo.version
if ($appVersion -notmatch '^\d+\.\d+\.\d+$') {
    Write-Error "Resolved version '$appVersion' is invalid (expected X.Y.Z)."
    exit 1
}
Write-Host "Packaging SC Telemetry MFD Bridge v$appVersion ..." -ForegroundColor Cyan

# 3. Clean & create staging directory
if (Test-Path $StageDir) {
    Remove-Item -Path $StageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

# 4. Copy untouched official signed node.exe + bridge source files
Copy-Item -Path $nodeExe -Destination (Join-Path $StageDir "node.exe") -Force
Copy-Item -Path (Join-Path $BridgeDir "server.js") -Destination $StageDir -Force
Copy-Item -Path (Join-Path $BridgeDir "launch-gui.js") -Destination $StageDir -Force
Copy-Item -Path (Join-Path $BridgeDir "package.json") -Destination $StageDir -Force
Copy-Item -Path (Join-Path $BridgeDir "package-lock.json") -Destination $StageDir -Force
Copy-Item -Path (Join-Path $BridgeDir "lib") -Destination (Join-Path $StageDir "lib") -Recurse -Force
Copy-Item -Path (Join-Path $BridgeDir "public") -Destination (Join-Path $StageDir "public") -Recurse -Force
$iconSrc = Join-Path $InstallerDir "sc-telemetry-mfd.ico"
if (Test-Path $iconSrc) {
    Copy-Item -Path $iconSrc -Destination (Join-Path $StageDir "sc-telemetry-mfd.ico") -Force
}

# Compile silent Windows GUI launcher (SC-Telemetry-MFD-Bridge.exe) so launching from Start Menu / Startup never opens a console window
$launcherTemplate = Join-Path $InstallerDir "bridge-launcher.cs.tmpl"
if (-not (Test-Path $launcherTemplate)) {
    Write-Error "Silent launcher template not found: $launcherTemplate"
    exit 1
}
$cscCandidates = @(
    (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
    (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe")
) | Where-Object { $_ -and (Test-Path $_) }
$cscExe = $cscCandidates | Select-Object -First 1
if (-not $cscExe) {
    Write-Error "Built-in .NET Framework 4.0 C# compiler (csc.exe) was not found."
    exit 1
}
$launcherSrcPath = Join-Path $DistDir "bridge-launcher.generated.cs"
$launcherOutPath = Join-Path $StageDir "SC-Telemetry-MFD-Bridge.exe"
$launcherSource = (Get-Content -Path $launcherTemplate -Raw) -replace '__APP_VERSION__', $appVersion
$cscArgs = @(
    '/nologo',
    '/target:winexe',
    '/optimize+',
    '/platform:x64',
    '/r:System.dll',
    '/r:System.Windows.Forms.dll',
    "/out:$launcherOutPath"
)
if (Test-Path $iconSrc) {
    $cscArgs += "/win32icon:$iconSrc"
}
$cscArgs += $launcherSrcPath
Write-Host "Compiling silent Windows launcher SC-Telemetry-MFD-Bridge.exe ..." -ForegroundColor Cyan
try {
    [System.IO.File]::WriteAllText($launcherSrcPath, $launcherSource, (New-Object System.Text.UTF8Encoding($false)))
    & $cscExe @cscArgs
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $launcherOutPath)) {
        Write-Error "Failed to compile SC-Telemetry-MFD-Bridge.exe (exit code $LASTEXITCODE)."
        exit 1
    }
} finally {
    Remove-Item -Path $launcherSrcPath -Force -ErrorAction SilentlyContinue
}
Write-Host "Compiled silent launcher: $launcherOutPath" -ForegroundColor Green

# Copy bundled proto & ship silhouette assets
Copy-Item -Path (Join-Path $RepoRoot "app\src\main\proto") -Destination (Join-Path $StageDir "proto") -Recurse -Force
Copy-Item -Path (Join-Path $RepoRoot "app\src\main\assets") -Destination (Join-Path $StageDir "assets") -Recurse -Force

# Stamp resolved version.json into staged app WITHOUT UTF-8 BOM (for non-git installed runtime)
$stampedVersion = @{
    major = $verInfo.major
    minor = $verInfo.minor
    patch = $verInfo.patch
} | ConvertTo-Json -Depth 3
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $StageDir "version.json"), $stampedVersion, $utf8NoBom)

# Verify the staged app resolves the exact expected version (never falls back to v1.0.0)
$stagedVerPath = (Join-Path $StageDir "lib\version.js") -replace '\\', '/'
$stageDirJs = $StageDir -replace '\\', '/'
$stagedVer = (& $nodeExe -e "console.log(require('$stagedVerPath').resolveAppVersion('$stageDirJs').version)").Trim()
if ($stagedVer -ne $appVersion) {
    Write-Error "Staged version verification failed: expected $appVersion but got '$stagedVer'."
    exit 1
}
Write-Host "Verified staged version: v$stagedVer" -ForegroundColor Green

# Install production-only node_modules into stage
Write-Host "Installing production Node dependencies into stage..." -ForegroundColor Cyan
Push-Location $StageDir
try {
    & npm ci --omit=dev --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        Write-Error "npm ci failed in staging folder."
        exit 1
    }
} finally {
    Pop-Location
}

# Optionally bundle the built Android APK + metadata so the Bridge can auto-update USB tablets offline
$builtApk = Join-Path $RepoRoot "app\build\outputs\apk\debug\app-debug.apk"
$builtApkMeta = Join-Path $RepoRoot "app\build\outputs\apk\debug\output-metadata.json"
if (Test-Path $builtApk) {
    $apkDest = Join-Path $StageDir "apk"
    New-Item -ItemType Directory -Path $apkDest -Force | Out-Null
    Copy-Item -Path $builtApk -Destination $apkDest -Force
    if (Test-Path $builtApkMeta) {
        Copy-Item -Path $builtApkMeta -Destination $apkDest -Force
    }
    Write-Host "Bundled Android APK into stage\apk for automatic USB tablet updates." -ForegroundColor Green
} else {
    Write-Host "No built Android APK found at $builtApk; run .\scripts\build-apk.ps1 first to bundle auto-update APK." -ForegroundColor Yellow
}

# Optionally bundle adb.exe + DLLs if present so USB SYNC works out of the box
if ($IncludeAdb) {
    $sdkCandidates = @(
        $(if ($env:ANDROID_HOME) { Join-Path $env:ANDROID_HOME "platform-tools" }),
        $(if ($env:ANDROID_SDK_ROOT) { Join-Path $env:ANDROID_SDK_ROOT "platform-tools" }),
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools" })
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ "adb.exe")) }

    $sdkTools = $sdkCandidates | Select-Object -First 1
    if (-not $sdkTools) {
        $adbCmd = Get-Command adb.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
        if ($adbCmd) { $sdkTools = Split-Path -Parent $adbCmd }
    }

    $adbFiles = @("adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll")
    if ($sdkTools -and (Test-Path (Join-Path $sdkTools "adb.exe"))) {
        $adbDest = Join-Path $StageDir "adb"
        New-Item -ItemType Directory -Path $adbDest -Force | Out-Null
        foreach ($f in $adbFiles) {
            $src = Join-Path $sdkTools $f
            if (Test-Path $src) { Copy-Item -Path $src -Destination $adbDest -Force }
        }
        Write-Host "Bundled ADB platform-tools from $sdkTools for built-in USB tablet SYNC." -ForegroundColor Green
    } else {
        Write-Host "Android SDK platform-tools not found; installer will auto-detect adb at runtime." -ForegroundColor Yellow
    }
}

Write-Host "Staged standalone bundle at: $StageDir" -ForegroundColor Green
if ($StageOnly) { exit 0 }

# 5. Locate Inno Setup Compiler (ISCC.exe — supports Inno Setup 7 and 6)
$iscc = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $iscc) {
    $candidates = @(
        (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 7\ISCC.exe"),
        (Join-Path $env:ProgramFiles "Inno Setup 7\ISCC.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 7\ISCC.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
        (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe")
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) {
            $iscc = $c
            break
        }
    }
}

if (-not $iscc) {
    if ($RequireInno) {
        Write-Error "Inno Setup (ISCC.exe) is required but was not found."
        exit 1
    }
    Write-Warning "Inno Setup (ISCC.exe) not found. Install Inno Setup 7 (or 6) from https://jrsoftware.org/isdl.php and re-run .\scripts\build-installer.ps1"
    Write-Host "The standalone staged app is ready to test right now at: $StageDir\node.exe $StageDir\launch-gui.js" -ForegroundColor Cyan
    exit 0
}

$issFile = Join-Path $InstallerDir "sc-telemetry-mfd-bridge.iss"
Write-Host "Compiling Inno Setup installer using: $iscc" -ForegroundColor Cyan
& $iscc "/DAppVersion=$appVersion" $issFile
if ($LASTEXITCODE -ne 0) {
    Write-Error "Inno Setup compilation failed (exit code $LASTEXITCODE)."
    exit 1
}

$outExe = Join-Path $DistDir "SC-Telemetry-MFD-Bridge-Setup-v$appVersion.exe"
if (Test-Path $outExe) {
    $sizeMb = [math]::Round((Get-Item $outExe).Length / 1MB, 2)
    Write-Host ""
    Write-Host "Installer built successfully ($sizeMb MB):" -ForegroundColor Green
    Write-Host "  $outExe" -ForegroundColor Cyan
}
