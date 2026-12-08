# Muestra si la tarea diaria del paper trading está corriendo bien y el último reporte.
#   npm run paper:estado
$nombre = 'cripto-bot paper trading'
$carpeta = $PSScriptRoot

$tarea = Get-ScheduledTask -TaskName $nombre -ErrorAction SilentlyContinue
if (-not $tarea) {
    Write-Output "NO hay tarea programada. Créala con:  npm run paper:programar"
} else {
    $info = Get-ScheduledTaskInfo -TaskName $nombre
    $ok = if ($info.LastTaskResult -eq 0) { 'OK' } else { "ERROR (código $($info.LastTaskResult))" }
    Write-Output "Tarea programada:  $($tarea.State)"
    Write-Output "Última corrida:    $($info.LastRunTime)  ->  $ok"
    Write-Output "Próxima corrida:   $($info.NextRunTime)"
}

$reporte = Join-Path $carpeta 'paper\reporte.txt'
if (Test-Path $reporte) {
    $edad = (Get-Date) - (Get-Item $reporte).LastWriteTime
    Write-Output "Reporte actualizado hace $([math]::Floor($edad.TotalHours)) horas"
    if ($edad.TotalHours -gt 30) { Write-Output "  ATENCIÓN: el reporte tiene más de un día. Revisa paper\errores.log" }
}

$errores = Join-Path $carpeta 'paper\errores.log'
if (Test-Path $errores) {
    Write-Output ""
    Write-Output "Últimos errores (paper\errores.log):"
    Get-Content $errores -Tail 3 -Encoding UTF8
}

if (Test-Path $reporte) {
    Write-Output ""
    Get-Content $reporte -Encoding UTF8
}
