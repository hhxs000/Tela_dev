@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "STORYDESK_WORKSPACE=D:\Tela"
set "STORYDESK_DATA=C:\Users\Lenovo\.zcode\cli\plugins\data\storydesk@inline"
node "%~dp0tools\start-web.mjs" %*
if errorlevel 1 (
  echo.
  pause
)
