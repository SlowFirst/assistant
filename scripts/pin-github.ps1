# 自动挑一个能连通的 github.com IP 写进 hosts（需要管理员权限）。
# 用法： powershell -ExecutionPolicy Bypass -File scripts\pin-github.ps1
#        powershell -ExecutionPolicy Bypass -File scripts\pin-github.ps1 -DryRun
param(
  [switch]$DryRun,
  [string[]]$Candidates = @(
    '20.200.245.247',
    '20.205.243.166',
    '20.27.177.113',
    '140.82.121.3',
    '140.82.112.3',
    '4.237.22.38'
  )
)

$ErrorActionPreference = 'Continue'

function Measure-Ip {
  param([string]$ip)
  try {
    $out = & curl.exe -sS -o NUL --max-time 4 --resolve "github.com:443:$ip" -w '%{http_code}' https://github.com 2>$null
    if ("$out".Trim() -eq '200') { return $true }
  } catch {
    return $false
  }
  return $false
}

Write-Host '逐个测试（每个 4 秒超时）…'
$best = $null
foreach ($ip in $Candidates) {
  if (Measure-Ip $ip) {
    Write-Host ("  {0,-16} 通" -f $ip)
    if (-not $best) { $best = $ip }
  } else {
    Write-Host ("  {0,-16} 不通" -f $ip)
  }
}

if (-not $best) {
  Write-Warning '所有候选都不通，hosts 未改动。可能是网络整体中断，或需要代理。'
  exit 1
}

Write-Host "选中：$best"

if ($DryRun) {
  Write-Host '（-DryRun，不写文件）'
  exit 0
}

$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$backup = "$hostsPath.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item -LiteralPath $hostsPath -Destination $backup -Force
Write-Host "已备份：$backup"

$lines = @(Get-Content -LiteralPath $hostsPath -Encoding ASCII)
$kept = @($lines | Where-Object {
  $_ -notmatch '^\s*[0-9a-fA-F:.%]+\s+.*\bgithub\.com\b' -and
  $_ -notmatch 'github\.com pinned'
})

$block = @(
  ''
  '# github.com pinned to a reachable address (scripts/pin-github.ps1). Remove this block to undo.'
  "$best github.com"
)

Set-Content -LiteralPath $hostsPath -Value (@($kept) + $block) -Encoding ASCII
& ipconfig /flushdns | Out-Null
Write-Host 'hosts 已更新，DNS 已刷新。'
exit 0
