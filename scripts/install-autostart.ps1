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

# 用 wscript 当宿主：powershell.exe 是控制台程序，即便是计划任务隐藏启动，
# 每 5 分钟也会闪一下黑框。wscript 是 GUI 子系统，完全不出现窗口。
$launcher = Join-Path $scriptRoot 'run-hidden.vbs'

$action = New-ScheduledTaskAction `
  -Execute 'wscript.exe' `
  -Argument ('//nologo "{0}" "{1}"' -f $launcher, $watchdog) `
  -WorkingDirectory $root

$triggerLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
# 等登录后 30 秒再起，避开开机时磁盘和网络还没就绪
$triggerLogon.Delay = 'PT30S'

# 只在登录时跑一次。开机后由看门狗拉起常驻的守护进程（它自己每 60 秒自检），
# 不再每 5 分钟触发——定时触发会在某些机器上闪黑框，且对日常使用没有额外价值。
# 代价：如果守护进程本身被系统杀掉，要等下次登录才会被补回来。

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
  -Trigger $triggerLogon `
  -Settings $settings `
  -Principal $principal `
  -Description '小助：登录时启动，之后由常驻守护进程每 60 秒自检' `
  -Force | Out-Null

$task = Get-ScheduledTask -TaskName $taskName
Write-Host ("已注册：{0}（{1}）" -f $task.TaskName, $task.State)
Write-Host ("看门狗脚本：{0}" -f $watchdog)
Write-Host "下次登录会自动启动；想立刻试就运行：Start-ScheduledTask -TaskName '$taskName'"
Write-Host "想取消：powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove"
