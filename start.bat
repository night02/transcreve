@echo off
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Criando ambiente Python...
  python -m venv .venv
)

if not exist ".venv\.instalado" (
  echo Instalando dependencias de transcricao...
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto :erro
  type nul > ".venv\.instalado"
)

echo Instalando dependencias do aplicativo...
call npm.cmd install
if errorlevel 1 goto :erro

call npm.cmd run dev
goto :fim

:erro
echo Falha na instalacao.
pause

:fim
