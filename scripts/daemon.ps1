# 小助守护进程：每分钟自检一次，缺什么补什么。
# 由任务计划程序在登录时拉起（scripts/install-autostart.ps1 注册）。
# 单实例：靠 data/daemon.lock 里的 pid 判断，进程名不是 powershell 就当作残留。

$ErrorActionPreference = 'Continue'
$scriptRoot = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $scriptRoot
$lockFile = Join-Path $root 'data\daemon.lock'
$logFile = Join-Path $root 'logs\daemon.log'
$startAll = Join-Path $scriptRoot 'start-all.ps1'

function Write-Log([string]$message) {
  try {
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
    Add-Content -Path $logFile -Value $line -Encoding UTF8
  } catch {
    # 日志写不了也不影响守护
  }
}

# 已经有守护在跑就退出，避免开机时被拉起两次
if (Test-Path $lockFile) {
  $oldPid = (Get-Content $lockFile -Raw).Trim()
  if ($oldPid) {
    $proc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'powershell') {
      Write-Log "已有守护进程 $oldPid，退出"
      exit 0
    }
  }
}

Set-Content -Path $lockFile -Value $PID -Encoding ASCII
Write-Log "守护启动，pid=$PID"

try {
  while ($true) {
    try {
      # start-all 本身是幂等的：健康的服务会跳过，缺什么起什么
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $startAll -Lan *> $null
      if ($LASTEXITCODE -ne 0) { Write-Log "start-all 退出码 $LASTEXITCODE" }
    } catch {
      Write-Log ("自检失败: " + $_.Exception.Message)
    }

    Start-Sleep -Seconds 60
  }
} finally {
  Remove-Item $lockFile -Force -ErrorAction SilentlyContinue
  Write-Log "守护退出"
}
