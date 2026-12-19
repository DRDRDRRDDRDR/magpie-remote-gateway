# Register (or remove) a hidden logon launcher for tunnel-magpie.mjs in the
# current user's Run key. No admin rights needed.
#
#   powershell -ExecutionPolicy Bypass -File install-autostart.ps1
#   powershell -ExecutionPolicy Bypass -File install-autostart.ps1 -Remove
#
# The launcher is a tiny VBS script (start-hidden.vbs) next to this file, so
# the bun console window stays hidden. Environment overrides for the tunnel
# (MAGPIE_TUNNEL_*) can be set as user environment variables before logon.
param(
    [string]$Bun = "",
    [switch]$Remove
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$entry = Join-Path $here "tunnel-magpie.mjs"
$vbs = Join-Path $here "start-hidden.vbs"
$runKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$runName = "magpie-opentunnel"

if ($Remove) {
    Remove-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
    if (Test-Path $vbs) { Remove-Item $vbs -Force }
    Write-Host "Removed $runName from the Run key."
    exit 0
}

if (-not $Bun) {
    $cmd = Get-Command bun.exe -ErrorAction SilentlyContinue
    if ($cmd) { $Bun = $cmd.Source }
}
if (-not $Bun -or -not (Test-Path $Bun)) {
    Write-Error "bun.exe not found. Install bun or pass -Bun <path to bun.exe>."
    exit 1
}
if (-not (Test-Path $entry)) { Write-Error "tunnel-magpie.mjs not found next to this script."; exit 1 }

$line = 'CreateObject("WScript.Shell").Run """' + $Bun + '"" ""' + $entry + '""", 0, False'
[System.IO.File]::WriteAllText($vbs, $line + "`r`n", (New-Object System.Text.ASCIIEncoding))

Set-ItemProperty -Path $runKey -Name $runName -Value ('wscript.exe "' + $vbs + '"')
Write-Host "Registered $runName -> wscript.exe `"$vbs`""
Write-Host "Start it now with: Start-Process wscript.exe -ArgumentList '`"$vbs`"'"
