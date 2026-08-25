$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$logDirectory = Join-Path $projectRoot 'logs'
$logFile = Join-Path $logDirectory 'crm-server.log'
$node = (Get-Command node -ErrorAction Stop).Source

New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
Set-Location $projectRoot

$minimumRestartDelaySeconds = 3
$maximumRestartDelaySeconds = 60
$stableRunSeconds = 60
$restartDelaySeconds = $minimumRestartDelaySeconds

function Write-WatchdogLog($message) {
    $message | Add-Content -LiteralPath $logFile -Encoding UTF8
}

while ($true) {
    $startedAt = Get-Date
    $serverExitCode = 1

    Write-WatchdogLog "[$(Get-Date -Format s)] Starting CRM server"

    try {
        & $node 'server.js' 2>&1 | ForEach-Object { Write-WatchdogLog $_ }
        $serverExitCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
    } catch {
        Write-WatchdogLog "[$(Get-Date -Format s)] CRM server failed to start: $($_.Exception.Message)"
    }

    $runDurationSeconds = ((Get-Date) - $startedAt).TotalSeconds
    Write-WatchdogLog "[$(Get-Date -Format s)] CRM server stopped with exit code $serverExitCode after $([Math]::Round($runDurationSeconds, 1)) seconds"

    if ($runDurationSeconds -ge $stableRunSeconds) {
        $restartDelaySeconds = $minimumRestartDelaySeconds
    }

    Write-WatchdogLog "[$(Get-Date -Format s)] Restarting CRM server in $restartDelaySeconds seconds"
    Start-Sleep -Seconds $restartDelaySeconds

    if ($runDurationSeconds -lt $stableRunSeconds) {
        $restartDelaySeconds = [Math]::Min($restartDelaySeconds * 2, $maximumRestartDelaySeconds)
    }
}
