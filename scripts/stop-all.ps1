# 停止 start-all.ps1 启起来的全部进程。
# 用法： powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'logs'

foreach ($name in 'app', 'chat', 'extract') {
  $pidFile = Join-Path $logDir "$name.pid"
  if (-not (Test-Path $pidFile)) { continue }

  $procId = Get-Content $pidFile -ErrorAction SilentlyContinue
  if ($procId) {
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc) {
      Stop-Process -Id $procId -Force
      Write-Host "[$name] 已停止 pid=$procId"
    } else {
      Write-Host "[$name] 进程已不在（pid=$procId）"
    }
  }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
