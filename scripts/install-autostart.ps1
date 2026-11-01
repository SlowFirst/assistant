# 注册/移除"小助"开机自启任务（登录时运行，隐藏窗口，不需要管理员）。
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $scriptRoot
$taskName = '小助 Daemon'
$daemon = Join-Path $scriptRoot 'daemon.ps1'

if (-not (Test-Path $daemon)) { throw "找不到守护脚本: $daemon" }

if ($Remove) {
  $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $existing) {
    Write-Host "没有自启任务，无需移除。"
    exit 0
  }
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host "已移除自启任务：$taskName"
  exit 0
}

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $daemon) `
  -WorkingDirectory $root

$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# 等登录后 30 秒再起，避开开机时磁盘和网络还没就绪
$trigger.Delay = 'PT30S'

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

$principal = New-ScheduledTaskPrincipal `
  -UserId "$env:USERDOMAIN\$env:USERNAME" `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description '小助：登录后自动启动本地模型与应用，并每分钟自检' `
  -Force | Out-Null

$task = Get-ScheduledTask -TaskName $taskName
Write-Host ("已注册：{0}（{1}）" -f $task.TaskName, $task.State)
Write-Host ("守护脚本：{0}" -f $daemon)
Write-Host "下次登录会自动启动；想立刻试就运行：Start-ScheduledTask -TaskName '$taskName'"
Write-Host "想取消：powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove"
