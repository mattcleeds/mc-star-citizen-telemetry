<#
.SYNOPSIS
    Builds the Android 8.1.0+ APK (debug) and runs unit tests.
#>
$ErrorActionPreference = "Stop"
Push-Location (Join-Path $PSScriptRoot "..")
try {
    .\gradlew.bat testDebugUnitTest assembleDebug
    $apk = Join-Path (Get-Location) "app\build\outputs\apk\debug\app-debug.apk"
    if (Test-Path $apk) {
        $sizeMb = [math]::Round((Get-Item $apk).Length / 1MB, 2)
        Write-Host ""
        Write-Host "APK built successfully ($sizeMb MB):" -ForegroundColor Green
        Write-Host "  $apk" -ForegroundColor Cyan
    }
} finally {
    Pop-Location
}
