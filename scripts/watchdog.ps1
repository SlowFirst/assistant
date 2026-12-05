# 看门狗：几秒内检查并修复，然后立刻退出。
# 由计划任务每 5 分钟调用一次。它自己不做长循环——长循环交给 daemon.ps1，
# 这样任务实例不会卡在 Running 状态（踩过一次：任务以为在跑，兜底触发全被忽略）。
#
# 职责：
#   1. 守护进程没活着 → 起一个（隐藏窗口，后台）
#   2. 模型或应用没起来 → 跑一次 start-all.ps1（幂等的）

$ErrorActionPreference = 'Continue'
$scriptRoot = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $scriptRoot
$lockFile = Join-Path $root 'data\daemon.lock'
$logFile = Join-Path $root 'logs\watchdog.log'
$daemon = Join-Path $scriptRoot 'daemon.ps1'
$startAll = Join-Path $scriptRoot 'start-all.ps1'

function Write-Log([string]$message) {
  try {
    Add-Content -Path $logFile -Value ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message) -Encoding UTF8
  } catch {}
}

function Test-Port([int]$port) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $ok = $client.ConnectAsync('127.0.0.1', $port).Wait(800) -and $client.Connected
    return $ok
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Get-DaemonPid {
  if (-not (Test-Path $lockFile)) { return $null }
  $value = (Get-Content $lockFile -Raw).Trim()
  if (-not $value) { return $null }
  $proc = Get-Process -Id $value -ErrorAction SilentlyContinue
  if ($proc -and $proc.ProcessName -eq 'powershell') { return [int]$value }
  return $null
}

# --- 1. 守护进程 ---
$daemonPid = Get-DaemonPid
if (-not $daemonPid) {
  Write-Log '守护进程不在，启动一个'
  Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
  Start-Process -FilePath 'powershell.exe' `
    -ArgumentList '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', $daemon `
    -WindowStyle Hidden | Out-Null
  Start-Sleep -Seconds 3
  $daemonPid = Get-DaemonPid
  Write-Log ('守护进程 pid=' + $(if ($daemonPid) { $daemonPid } else { '启动失败' }))
}

# --- 2. 服务 ---
$appUp = Test-Port 8787
$chatUp = Test-Port 11435
$extractUp = Test-Port 11436

if (-not ($appUp -and $chatUp -and $extractUp)) {
  Write-Log ("服务不全：app={0} chat={1} extract={2}，执行 start-all" -f $appUp, $chatUp, $extractUp)
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $startAll -Lan *> $null
  Write-Log 'start-all 已执行'
}
