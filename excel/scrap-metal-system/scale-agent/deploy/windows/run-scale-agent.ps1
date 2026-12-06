# Starts the scale agent with the settings in scale-agent.env (same folder). ASCII only: PS 5.1 needs a BOM otherwise.
param([switch]$DryRun, [switch]$Check, [switch]$StopRunning)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

if ($StopRunning) {
    # Frees the COM port for the self-check. schtasks /End kills only the task's powershell: cmd -> py -> python live on
    # and keep the port. Takes the restart loop first so it cannot start another one. Excludes this process by id.
    $mine = @(Get-CimInstance Win32_Process | Where-Object {
        $_.ProcessId -ne $PID -and $_.CommandLine -match 'run-scale-agent\.ps1|scale_agent\.agent'
    } | Sort-Object { if ($_.CommandLine -match 'run-scale-agent\.ps1') { 0 } else { 1 } })
    foreach ($p in $mine) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Write-Output ('Stopped ' + $mine.Count + ' reader process(es).')
    exit 0
}

foreach ($line in Get-Content -Encoding UTF8 (Join-Path $dir 'scale-agent.env')) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { continue }
    $i = $t.IndexOf('=')
    if ($i -lt 1) { continue }
    [Environment]::SetEnvironmentVariable($t.Substring(0, $i).Trim(), $t.Substring($i + 1).Trim(), 'Process')
}
# Python would otherwise write logs in the console code page and can fail on some characters
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'

if ($Check) {
    # Self-check: network -> server -> key -> COM port -> scale. Sends no reading to the server and nothing to the scale.
    py -3 -u -m scale_agent.check
    exit $LASTEXITCODE
}

if ($DryRun) {
    # Prints readings on this screen. Sends nothing to any server.
    py -3 -u -m scale_agent.agent --dry-run
    exit $LASTEXITCODE
}

$log = Join-Path $dir 'scale-agent.log'
while ($true) {
    cmd /c "py -3 -u -m scale_agent.agent >> `"$log`" 2>&1"
    Start-Sleep -Seconds 5
}
