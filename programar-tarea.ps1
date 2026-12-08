# =====================================================================
#  Programa en Windows la corrida diaria del paper trading.
#
#  Uso (en PowerShell, dentro de la carpeta del proyecto):
#    powershell -ExecutionPolicy Bypass -File programar-tarea.ps1            -> crear / actualizar la tarea
#    powershell -ExecutionPolicy Bypass -File programar-tarea.ps1 -Quitar    -> borrar la tarea
#
#  La vela diaria de Binance cierra a las 00:00 UTC. La tarea corre 20 minutos
#  después (en tu hora local). Si la PC estaba apagada a esa hora, corre en cuanto
#  se encienda. Si estaba SUSPENDIDA (no apagada) y conectada a la corriente, la despierta.
#  La salida queda en paper\salida.log y el reporte en paper\reporte.txt.
# =====================================================================
param([switch]$Quitar)

$nombre = 'cripto-bot paper trading'

if ($Quitar) {
    Unregister-ScheduledTask -TaskName $nombre -Confirm:$false
    Write-Output "Tarea '$nombre' eliminada."
    return
}

$carpeta = $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
New-Item -ItemType Directory -Force (Join-Path $carpeta 'paper') | Out-Null

# 00:20 UTC convertido a tu hora local
$hora = ([DateTime]::SpecifyKind([DateTime]::UtcNow.Date.AddMinutes(20), 'Utc')).ToLocalTime()

$accion = New-ScheduledTaskAction -Execute 'cmd.exe' `
    -Argument "/c `"`"$node`" paper.js >> paper\salida.log 2>&1`"" `
    -WorkingDirectory $carpeta
$disparador = New-ScheduledTaskTrigger -Daily -At $hora
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15)

Register-ScheduledTask -TaskName $nombre -Action $accion -Trigger $disparador -Settings $ajustes `
    -Description 'Corre node paper.js una vez al día (dinero ficticio).' -Force | Out-Null

Write-Output "Tarea '$nombre' programada todos los días a las $($hora.ToString('HH:mm')) (hora local)."
Write-Output "Para correrla ahora mismo:  Start-ScheduledTask -TaskName '$nombre'"
