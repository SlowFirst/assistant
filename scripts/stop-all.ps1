# 停止 start-all.ps1 启起来的全部进程。
# 注意：pid 会被系统复用（今天遇到过 chat.pid 指向 audiodg.exe），
# 所以停之前必须核对进程名，否则可能误杀无关进程。
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'logs'

$expected = @{ app = 'node'; chat = 'llama-server'; extract = 'llama-server' }

foreach ($name in 'app', 'chat', 'extract') {
  $pidFile = Join-Path $logDir "$name.pid"
  if (-not (Test-Path $pidFile)) { continue }

  $procId = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if (-not $procId) {
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    continue
  }

  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $proc) {
    Write-Host "[$name] 进程已不在（pid=$procId）"
  } elseif ($proc.ProcessName -ne $expected[$name]) {
    Write-Host ("[{0}] pid {1} 现在是 {2}（pid 被复用了），跳过" -f $name, $procId, $proc.ProcessName)
  } else {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    Write-Host "[$name] 已停止 pid=$procId"
  }

  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
