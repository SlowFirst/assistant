# 注册/移除"小助"开机自启任务（登录时运行，隐藏窗口，不需要管理员）。
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $PSCommandPath
$root = Split-Path -Parent $scriptRoot
$taskName = '小助 Daemon'
$watchdog = Join-Path $scriptRoot 'watchdog.ps1'

if (-not (Test-Path $watchdog)) { throw "找不到看门狗脚本: $watchdog" }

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
  -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $watchdog) `
  -WorkingDirectory $root

$triggerLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# 等登录后 30 秒再起，避开开机时磁盘和网络还没就绪
$triggerLogon.Delay = 'PT30S'

# 兜底：每 5 分钟再看一眼。
# 守护脚本自己是单实例（data/daemon.lock），重复触发只会立刻退出，
# 但万一守护进程被系统杀掉（休眠/注销），下一次触发会把它补回来。
$triggerRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) `
  -RepetitionInterval (New-TimeSpan -Minutes 5) `
  -RepetitionDuration (New-TimeSpan -Days 3650)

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
  -Trigger @($triggerLogon, $triggerRepeat) `
  -Settings $settings `
  -Principal $principal `
  -Description '小助：每 5 分钟检查一次，保证守护进程与模型/应用都在运行' `
  -Force | Out-Null

$task = Get-ScheduledTask -TaskName $taskName
Write-Host ("已注册：{0}（{1}）" -f $task.TaskName, $task.State)
Write-Host ("看门狗脚本：{0}" -f $watchdog)
Write-Host "下次登录会自动启动；想立刻试就运行：Start-ScheduledTask -TaskName '$taskName'"
Write-Host "想取消：powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove"
