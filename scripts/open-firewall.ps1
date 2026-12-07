<#
.SYNOPSIS
    Opens TCP 5000 (backend) and 5173 (viewer) in the Windows firewall, so a tablet
    on the same network or on the laptop's mobile hotspot can connect.
    Run once in an admin PowerShell. Remove again with -Remove.
#>
param([switch]$Remove)

$ErrorActionPreference = "Stop"
$rules = @(
    @{ Name = "Hackathon backend 5000"; Port = 5000 },
    @{ Name = "Hackathon viewer 5173";  Port = 5173 }
)

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw "Run this in an admin PowerShell (right-click > Run as administrator)." }

foreach ($r in $rules) {
    Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    if (-not $Remove) {
        New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Protocol TCP -LocalPort $r.Port `
            -Action Allow -Profile Any | Out-Null
        Write-Host "opened $($r.Port)" -ForegroundColor Green
    } else {
        Write-Host "removed $($r.Port)"
    }
}

if (-not $Remove) {
    Write-Host ""
    Write-Host "Laptop IP addresses (use one of these on the tablet, port 5000):"
    Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
        ForEach-Object { "  $($_.IPAddress)  ($($_.InterfaceAlias))" }
}
