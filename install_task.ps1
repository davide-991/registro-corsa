# Crea l'attività pianificata: sync alle 09:00, 09:30 e 14:00; se il PC era spento, parte appena possibile.
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$act = New-ScheduledTaskAction -Execute "$dir\sync.bat" -WorkingDirectory $dir
$trg = @((New-ScheduledTaskTrigger -Daily -At 09:00), (New-ScheduledTaskTrigger -Daily -At 09:30), (New-ScheduledTaskTrigger -Daily -At 14:00))
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
Register-ScheduledTask -TaskName "Registro di corsa - sync Garmin" -Action $act -Trigger $trg -Settings $set -Force | Out-Null
Write-Host "Attività creata. Per provarla subito: Start-ScheduledTask -TaskName 'Registro di corsa - sync Garmin'"
