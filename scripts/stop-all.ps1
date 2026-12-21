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

# 补一刀：pid 文件可能被启动竞态覆盖成死 pid，按端口找真正在监听的进程。
# 只停进程名对得上的，避免误杀。
$ports = @{ 8787 = 'node'; 11435 = 'llama-server'; 11436 = 'llama-server' }
foreach ($port in $ports.Keys) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { continue }

  $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -eq $ports[$port]) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    Write-Host ("[port {0}] 已停止 {1} pid={2}" -f $port, $proc.ProcessName, $proc.Id)
  }
}
