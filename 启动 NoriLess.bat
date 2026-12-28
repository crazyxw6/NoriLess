@echo off
chcp 65001 >nul
cd /d "%~dp0"
title NoriLess

if not exist "node_modules" (
  echo [NoriLess] 首次运行，正在安装依赖，请稍候...
  call npm install
  if errorlevel 1 (
    echo [NoriLess] 安装失败，请确认已安装 Node.js。
    pause
    exit /b 1
  )
)

echo [NoriLess] 正在启动本地服务...
echo [NoriLess] 关闭此黑色窗口即可停止运行。
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:5173"
call npm run dev -- --host 127.0.0.1 --port 5173
pause
