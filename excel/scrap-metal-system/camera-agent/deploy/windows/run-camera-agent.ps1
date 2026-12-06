# Starts the camera agent. Settings are read by the agent itself from camera-agent.env in this folder. ASCII only: PS 5.1 needs a BOM otherwise.
param([switch]$Check, [switch]$StopRunning)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

if ($StopRunning) {
    # Takes the restart loop first so it cannot start another one. Excludes this process by id.
    $mine = @(Get-CimInstance Win32_Process | Where-Object {
        $_.ProcessId -ne $PID -and $_.CommandLine -match 'run-camera-agent\.ps1|camera_agent\.agent'
    } | Sort-Object { if ($_.CommandLine -match 'run-camera-agent\.ps1') { 0 } else { 1 } })
    foreach ($p in $mine) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Write-Output ('Stopped ' + $mine.Count + ' camera agent process(es).')
    exit 0
}

# Python would otherwise write logs in the console code page and can fail on some characters
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'

if ($Check) {
    # Self-check: settings -> NVR -> one still image of camera 4 -> relay key -> disk. Saves nothing, changes nothing on the NVR.
    py -3 -u -m camera_agent.check --channel 4
    exit $LASTEXITCODE
}

$log = Join-Path $dir 'camera-agent.log'
while ($true) {
    cmd /c "py -3 -u -m camera_agent.agent >> `"$log`" 2>&1"
    Start-Sleep -Seconds 5
}
