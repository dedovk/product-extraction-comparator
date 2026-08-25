$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$startScript = Join-Path $PSScriptRoot 'start-crm.ps1'
$taskName = 'CRM Web Server'
$powerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue

if (-not $node -or -not $npm) {
    throw 'Node.js is not installed. Install Node.js LTS, then run INSTALL_CRM.cmd again.'
}

Set-Location $projectRoot

Write-Host '1/4 Installing dependencies...'
& $npm.Source 'ci'
if ($LASTEXITCODE -ne 0) {
    throw "npm ci failed with exit code $LASTEXITCODE."
}

Write-Host '2/4 Building CRM...'
& $npm.Source 'run' 'build'
if ($LASTEXITCODE -ne 0) {
    throw "npm run build failed with exit code $LASTEXITCODE."
}

Write-Host '3/4 Configuring Windows automatic startup...'
$action = New-ScheduledTaskAction `
    -Execute $powerShell `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$startScript`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew

$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}

Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Force | Out-Null

Write-Host '4/4 Starting CRM...'
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 2
Start-Process 'http://localhost:3002/'

Write-Host ''
Write-Host 'CRM installation completed successfully.' -ForegroundColor Green
Write-Host 'The CRM is available at http://localhost:3002/'
Write-Host 'It will start automatically after every Windows logon.'
