<#
.SYNOPSIS
    Starts backend, drones and viewer, each in its own PowerShell window.

.EXAMPLE
    .\scripts\run-all.ps1               # backend + one drone per dock + viewer
    .\scripts\run-all.ps1 -Count 3      # 3 drones
    .\scripts\run-all.ps1 -Mock         # backend with its built-in mock drone, no Python
    .\scripts\run-all.ps1 -NoViewer     # backend + drones only
#>
param(
    [int]$Count = 0,          # 0 = one drone per dock in shared/map.json
    [switch]$Mock,            # backend --mock instead of the Python drone layer
    [switch]$NoViewer,
    [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Require($cmd, $hint) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "'$cmd' not found. $hint"
    }
}

function Start-Window($title, $dir, $command) {
    # -NoExit keeps the window open, so errors stay readable
    $script = "`$Host.UI.RawUI.WindowTitle = '$title'; Set-Location '$dir'; $command"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $script | Out-Null
    Write-Host "started $title" -ForegroundColor Green
}

Require "dotnet" "Install the .NET 11 SDK."
if (-not $Mock) { Require $Python "Install Python 3.11+ or pass -Python py." }
if (-not $NoViewer) { Require "npm" "Install Node.js 20+." }

# 1. Backend. The csproj targets a newer .NET than some laptops have (and `-p:TargetFramework` does not
# override it). In that case run a throw-away copy (.run-backend, git-ignored) that targets the installed SDK.
$backendDir = Join-Path $root "backend"
$csprojPath = Join-Path $backendDir "Ignis.Backend.csproj"
if ((Get-Content $csprojPath -Raw) -match "<TargetFramework>net(\d+)\.0</TargetFramework>") {
    $target = [int]$Matches[1]
    $sdk = [int]((dotnet --version) -split "\.")[0]
    if ($sdk -lt $target) {
        Write-Host "backend targets net$target.0 but SDK $sdk is installed: running a copy built for net$sdk.0" -ForegroundColor Yellow
        $backendDir = Join-Path $root ".run-backend"
        robocopy (Join-Path $root "backend") $backendDir /MIR /XD bin obj tests /NFL /NDL /NJH /NJS /NP | Out-Null
        (Get-Content (Join-Path $backendDir "Ignis.Backend.csproj")) -replace "net$target\.0", "net$sdk.0" |
            Set-Content (Join-Path $backendDir "Ignis.Backend.csproj")
    }
}
$backendArgs = if ($Mock) { "dotnet run -- --mock" } else { "dotnet run" }
Start-Window "backend :5000" $backendDir $backendArgs

# 2. Drones: wait until the backend answers, then connect
if (-not $Mock) {
    $countArg = if ($Count -gt 0) { "--count $Count" } else { "" }
    $wait = "while (-not (Test-NetConnection localhost -Port 5000 -InformationLevel Quiet -WarningAction SilentlyContinue)) { Write-Host 'waiting for backend...'; Start-Sleep 2 }"
    $deps = "& $Python -m pip install -q -r drones/requirements.txt"
    Start-Window "drones" $root "$deps; $wait; & $Python -m drones --host localhost $countArg"
}

# 3. Viewer
if (-not $NoViewer) {
    $viewerDir = Join-Path $root "viewer"
    $install = if (Test-Path (Join-Path $viewerDir "node_modules")) { "" } else { "npm install; " }
    Start-Window "viewer :5173" $viewerDir "${install}npm run dev -- --host"
}

Write-Host ""
Write-Host "Viewer:  http://localhost:5173"
Write-Host "Backend: http://localhost:5000  (hub /hub, drones /drones)"
Write-Host "Close a window or press Ctrl+C in it to stop that part."
