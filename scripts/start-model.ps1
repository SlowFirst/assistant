# 启动本地模型服务（llama.cpp），供 ASSISTANT_LLM=openai 使用。
# 环境变量可覆盖：LLAMA_BIN、LLAMA_MODEL、LLAMA_PORT
param(
  [string]$Bin   = $(if ($env:LLAMA_BIN) { $env:LLAMA_BIN } else { "$env:USERPROFILE\Downloads\llama\bin\llama-server.exe" }),
  [string]$Model = $(if ($env:LLAMA_MODEL) { $env:LLAMA_MODEL } else { "$env:USERPROFILE\models\qwen2.5-1.5b-instruct-q4_k_m.gguf" }),
  [int]$Port     = $(if ($env:LLAMA_PORT) { [int]$env:LLAMA_PORT } else { 11435 }),
  [int]$Threads  = $(if ($env:LLAMA_THREADS) { [int]$env:LLAMA_THREADS } else { 8 })
)

if (-not (Test-Path $Bin))   { throw "找不到 llama-server：$Bin" }
if (-not (Test-Path $Model)) { throw "找不到模型文件：$Model" }

Write-Host "模型: $Model"
Write-Host "监听: http://127.0.0.1:$Port/v1  (线程 $Threads)"

& $Bin -m $Model --host 127.0.0.1 --port $Port -c 4096 -t $Threads -ngl 0
