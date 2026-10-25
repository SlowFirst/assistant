@echo off
chcp 936 >nul 2>nul
setlocal enabledelayedexpansion
title Git 代理诊断与配置
cd /d "%~dp0"

set "CANDIDATES=7890 7897 10809 10808 1080 2080 8080 8081 8888 20171"

:MENU
cls
echo ============================================================
echo               Git 代理诊断与配置工具
echo ============================================================
echo   当前目录: %CD%
echo.
git rev-parse --is-inside-work-tree >nul 2>nul
if errorlevel 1 (
    echo   [警告] 当前目录不是 git 仓库，推送功能不可用
) else (
    for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD 2^>NUL') do echo   当前分支: %%b
)
echo.
echo   当前全局代理设置:
set "HASPROXY="
for %%k in (http.proxy https.proxy) do (
    for /f "delims=" %%v in ('git config --global --get %%k 2^>NUL') do (
        echo     %%k = %%v
        set "HASPROXY=1"
    )
)
if not defined HASPROXY echo     (未设置)
echo.
echo ------------------------------------------------------------
echo   [1] 自动探测本机代理端口并配置
echo   [2] 手动指定代理端口
echo   [3] 测试 GitHub 连通性
echo   [4] 取消 git 全局代理
echo   [5] 推送当前分支到 origin
echo   [0] 退出
echo ------------------------------------------------------------
set "CH="
set /p "CH=请输入选项: "
if "%CH%"=="1" goto AUTODETECT
if "%CH%"=="2" goto MANUAL
if "%CH%"=="3" goto TEST
if "%CH%"=="4" goto CLEAR
if "%CH%"=="5" goto PUSH
if "%CH%"=="0" goto END
goto MENU

REM ============================================================
:AUTODETECT
cls
echo 正在探测本机代理端口，请稍候...
echo.
where curl >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 curl.exe
    echo        Windows 10 1803 及以上自带; 或已安装 Git for Windows 也可使用其自带 curl。
    echo.
    pause
    goto MENU
)
set "FOUND="
for %%P in (%CANDIDATES%) do (
    if not defined FOUND call :TryPort %%P
)
echo.
if defined FOUND (
    echo [OK] 找到可用代理: !FOUND!
    call :ApplyProxy "!FOUND!"
) else (
    echo [失败] 未在常见端口找到可用代理。
    echo        请确认 Clash / Clash Verge / v2rayN 等软件已启动并选好节点，
    echo        然后用 [2] 手动指定端口。
    echo.
    echo 当前本机监听的端口如下，可从中查找代理端口:
    netstat -ano ^| findstr "LISTENING" ^| findstr /C:"127.0.0.1:"
)
echo.
pause
goto MENU

REM ============================================================
:TryPort
set "P=%~1"
set "CODE="
for /f "delims=" %%C in ('curl -s -o NUL -w "%%{http_code}" --max-time 6 --proxy http://127.0.0.1:%P% https://github.com 2^>NUL') do set "CODE=%%C"
if not "%CODE%"=="" if not "%CODE%"=="000" (
    set "FOUND=http://127.0.0.1:%P%"
    echo   HTTP   端口 %P% ... 可用 (HTTP %CODE%)
    goto :eof
)
set "CODE="
for /f "delims=" %%C in ('curl -s -o NUL -w "%%{http_code}" --max-time 6 --proxy socks5h://127.0.0.1:%P% https://github.com 2^>NUL') do set "CODE=%%C"
if not "%CODE%"=="" if not "%CODE%"=="000" (
    set "FOUND=socks5h://127.0.0.1:%P%"
    echo   SOCKS5 端口 %P% ... 可用 (HTTP %CODE%)
    goto :eof
)
echo   端口 %P% ... 不可用
goto :eof

REM ============================================================
:ApplyProxy
set "PX=%~1"
echo.
echo 正在写入 git 全局代理配置 ...
git config --global http.proxy "%PX%"
git config --global https.proxy "%PX%"
echo   http.proxy  = %PX%
echo   https.proxy = %PX%
echo.
echo 验证远端仓库连通性 ...
git ls-remote --heads origin >nul 2>&1
if errorlevel 1 (
    echo   [警告] 访问 origin 失败。请确认当前目录是仓库且远端地址正确，
    echo          或用 [3] 单独测试网络。
) else (
    echo   [OK] 远端仓库可访问，可以推送。
)
goto :eof

REM ============================================================
:MANUAL
cls
echo 手动配置代理
echo.
set "PORT="
set /p "PORT=请输入代理端口(例如 7890, 直接回车返回): "
if "%PORT%"=="" goto MENU
set "TYPE="
set /p "TYPE=代理类型 [1=HTTP 2=SOCKS5] (直接回车默认 HTTP): "
if "%TYPE%"=="2" (
    set "PX=socks5h://127.0.0.1:%PORT%"
) else (
    set "PX=http://127.0.0.1:%PORT%"
)
call :ApplyProxy "%PX%"
echo.
pause
goto MENU

REM ============================================================
:TEST
cls
echo 测试到 GitHub 的连通性
echo.
set "PX="
for /f "delims=" %%v in ('git config --global --get https.proxy 2^>NUL') do set "PX=%%v"
if not defined PX (
    echo 当前未设置代理，执行直连测试 ...
    curl -s -o NUL -w "直连 https://github.com 返回: %%{http_code}  耗时: %%{time_total}s\n" --max-time 15 https://github.com
) else (
    echo 使用代理: %PX%
    curl -s -o NUL -w "通过代理访问 https://github.com 返回: %%{http_code}  耗时: %%{time_total}s\n" --max-time 15 --proxy "%PX%" https://github.com
)
echo.
echo 返回 200 / 301 表示通畅; 返回 000 表示连接失败。
echo.
pause
goto MENU

REM ============================================================
:CLEAR
cls
git config --global --unset http.proxy >nul 2>nul
git config --global --unset https.proxy >nul 2>nul
echo 已取消 git 全局代理。
echo.
pause
goto MENU

REM ============================================================
:PUSH
cls
git rev-parse --is-inside-work-tree >nul 2>nul
if errorlevel 1 (
    echo [错误] 当前目录不是 git 仓库，请把本脚本放到仓库根目录再运行。
    echo.
    pause
    goto MENU
)
set "BR="
for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD 2^>NUL') do set "BR=%%b"
echo 即将推送分支: %BR%  到 origin
set "YES="
set /p "YES=确认推送? (Y/N): "
if /i not "%YES%"=="Y" goto MENU
echo.
git push --progress origin HEAD
if errorlevel 1 (
    echo.
    echo [失败] 推送未成功。建议先用 [3] 测试连通性，或检查代理端口。
) else (
    echo.
    echo [OK] 推送完成。
)
echo.
pause
goto MENU

REM ============================================================
:END
endlocal
exit /b 0
