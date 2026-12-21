# 一键启动：两个模型服务 + 应用。进程隐藏窗口独立运行，关掉终端也不影响。
# 用法： powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1
#        powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Lan    # 允许手机访问
#        powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -NoApp
param(
  [switch]$NoApp,
  [switch]$Lan,
  [string]$LlamaBin = '',
  [string]$ModelDir = '',
  [int]$Threads = 0
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

if (-not $LlamaBin) {
  if ($env:LLAMA_BIN) { $LlamaBin = $env:LLAMA_BIN } else { $LlamaBin = "$env:USERPROFILE\Downloads\llama\bin\llama-server.exe" }
}
if (-not $ModelDir) {
  if ($env:MODEL_DIR) { $ModelDir = $env:MODEL_DIR } else { $ModelDir = "$env:USERPROFILE\models" }
}
if ($Threads -le 0) {
  if ($env:LLAMA_THREADS) { $Threads = [int]$env:LLAMA_THREADS } else { $Threads = 8 }
}

if (-not (Test-Path $LlamaBin)) { throw "找不到 llama-server：$LlamaBin（用 -LlamaBin 指定）" }

$services = @(
  @{ name = 'chat';    port = 11435; model = (Join-Path $ModelDir 'qwen2.5-1.5b-instruct-q4_k_m.gguf') },
  @{ name = 'extract'; port = 11436; model = (Join-Path $ModelDir 'qwen2.5-3b-instruct-q4_k_m.gguf') }
)

function Test-Port {
  param([int]$Port)
  try {
    $null = Invoke-RestMethod ("http://127.0.0.1:{0}/v1/models" -f $Port) -TimeoutSec 2
    return $true
  } catch {
    return $false
  }
}

foreach ($svc in $services) {
  $pidFile = Join-Path $logDir ($svc.name + '.pid')

  # 只看 pid 存活会误判：pid 可能已被别的进程复用，或者进程活着但模型没加载完
  if (Test-Port $svc.port) {
    Write-Host ("[{0}] 端口 {1} 已就绪，跳过" -f $svc.name, $svc.port)
    continue
  }

  if (Test-Path $pidFile) {
    $old = Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1
    $oldProc = if ($old) { Get-Process -Id $old -ErrorAction SilentlyContinue } else { $null }

    # pid 会被复用：确认它真的是 llama-server 才停
    if ($oldProc -and $oldProc.ProcessName -eq 'llama-server') {
      Write-Host ("[{0}] pid {1} 还活着但端口 {2} 没响应，重启它" -f $svc.name, $old, $svc.port)
      Stop-Process -Id $old -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 1
    } elseif ($oldProc) {
      Write-Host ("[{0}] pid {1} 现在是 {2}，不是模型进程，忽略" -f $svc.name, $old, $oldProc.ProcessName)
    }

    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  }

  if (-not (Test-Path $svc.model)) {
    Write-Warning ("[{0}] 缺少模型 {1}，跳过" -f $svc.name, $svc.model)
    continue
  }

  $args = @('-m', $svc.model, '--host', '127.0.0.1', '--port', $svc.port,
            '-c', '4096', '-t', $Threads, '-ngl', '0', '-np', '1', '--no-webui')
  $proc = Start-Process -FilePath $LlamaBin -ArgumentList $args -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir ($svc.name + '.log')) `
    -RedirectStandardError  (Join-Path $logDir ($svc.name + '.err.log'))

  $proc.Id | Set-Content -Path $pidFile
  Write-Host ("[{0}] 启动中 pid={1} 端口 {2}" -f $svc.name, $proc.Id, $svc.port)
}

foreach ($svc in $services) {
  $ready = $false
  for ($i = 0; $i -lt 30; $i += 1) {
    try {
      $null = Invoke-RestMethod ("http://127.0.0.1:{0}/v1/models" -f $svc.port) -TimeoutSec 2
      $ready = $true
      break
    } catch {
      Start-Sleep -Seconds 2
    }
  }
  if ($ready) { Write-Host ("[{0}] 就绪" -f $svc.name) }
  else { Write-Host ("[{0}] 未就绪，看 logs/{0}.err.log" -f $svc.name) }
}

if ($NoApp) { return }

$appPid = Join-Path $logDir 'app.pid'

$appHealthy = $false
try {
  $null = Invoke-RestMethod 'http://127.0.0.1:8787/api/health' -TimeoutSec 2
  $appHealthy = $true
} catch {
  $appHealthy = $false
}

if ($appHealthy) {
  Write-Host '[app] 已在运行，跳过'
  return
}

if (Test-Path $appPid) {
  $old = Get-Content $appPid -ErrorAction SilentlyContinue | Select-Object -First 1
  # 只认 "node + server/index.mjs"：pid 会被复用，别把别的 node 进程杀掉
  $oldInfo = if ($old) { Get-CimInstance Win32_Process -Filter ("ProcessId=" + $old) -ErrorAction SilentlyContinue } else { $null }
  if ($oldInfo -and $oldInfo.Name -eq 'node.exe' -and $oldInfo.CommandLine -match 'server[\\/]index\.mjs') {
    Write-Host ("[app] pid {0} 还活着但端口没响应，重启它" -f $old)
    Stop-Process -Id $old -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
  }
  Remove-Item $appPid -Force -ErrorAction SilentlyContinue
}

$env:ASSISTANT_LLM = 'openai'
$env:ASSISTANT_OPENAI_BASE = 'http://127.0.0.1:11435/v1'
$env:ASSISTANT_MODEL = 'qwen2.5-1.5b-instruct'
$env:ASSISTANT_EXTRACT_BASE = 'http://127.0.0.1:11436/v1'
$env:ASSISTANT_EXTRACT_MODEL = 'qwen2.5-3b-instruct'

if ($Lan) {
  $env:HOST = '0.0.0.0'
  $lanIp = ([System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' } |
    Select-Object -First 1).IPAddressToString
  if (-not $lanIp) { $lanIp = '<本机局域网IP>' }
}

$app = Start-Process -FilePath 'node' -ArgumentList @('server/index.mjs') -WorkingDirectory $root `
  -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $logDir 'app.log') `
  -RedirectStandardError  (Join-Path $logDir 'app.err.log')

Start-Sleep -Seconds 2

# 启动有竞态：守护和看门狗同时跑时，第二个实例会因端口占用立刻退出。
# 所以以"真正在监听 8787 的进程"为准写 pid，而不是刚拉起的那个。
$appId = $app.Id
$listener = Get-NetTCPConnection -State Listen -LocalPort 8787 -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $owner = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
  if ($owner -and $owner.ProcessName -eq 'node') { $appId = $owner.Id }
}

if ($app.HasExited -and -not $listener) {
  Write-Host '[app] 启动后立刻退出了，最后几行错误：'
  Get-Content (Join-Path $logDir 'app.err.log') -Tail 5 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ("      " + $_) }
  Remove-Item $appPid -Force -ErrorAction SilentlyContinue
  return
}

if (Test-Path $appPid) { Remove-Item $appPid -Force -ErrorAction SilentlyContinue }
if ($appId) { $appId | Set-Content -Path $appPid }

if ($Lan) {
  Write-Host ("[app] pid={0} → 本机 http://127.0.0.1:8787 · 手机 http://{1}:8787" -f $appId, $lanIp)
  Write-Host '      手机需在同一 WiFi；连不上就先看 Windows 网络是不是"专用网络"，以及防火墙是否放行了 8787。'
} else {
  Write-Host ("[app] pid={0} → http://127.0.0.1:8787" -f $appId)
}
