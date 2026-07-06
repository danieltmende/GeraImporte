@echo off
title GeraImporte
cd /d "%~dp0"

echo.
echo  GeraImporte - iniciando...
echo  Pasta: %CD%
echo.

for /f "tokens=5" %%a in ('netstat -ano ^| findstr :3847 ^| findstr LISTENING') do (
  echo  Encerrando processo antigo na porta 3847 (PID %%a)...
  taskkill /PID %%a /F >nul 2>&1
)

npm start
