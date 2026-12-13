@echo off
chcp 65001 >nul
title Instalar IA gratuita da Aurora
color 0B

echo ================================================
echo        AURORA - INSTALADOR DE IA GRATUITA
echo =============================================
echo.
where ollama >nul 2>&1
if errorlevel 1 (
  echo Ollama nao encontrado. Tentando instalar pelo Windows Package Manager...
  where winget >nul 2>&1
  if errorlevel 1 goto manual
  winget install --id Ollama.Ollama -e
  if errorlevel 1 goto manual
  echo.
  echo Ollama instalado. Feche esta janela, abra o Ollama pelo menu Iniciar,
  echo depois execute este arquivo novamente para baixar o modelo.
  pause
  exit /b 0
)
echo Escolha o modelo local da Aurora:
echo [1] Qwen 3.5 2B - leve, ideal para comecar
echo [2] Qwen 3.5 4B - melhor qualidade, usa mais memoria
echo [3] Qwen 3.5 9B - para computadores com mais memoria
echo.
choice /C 123 /T 15 /D 1 /M "Qual baixar? Em 15 segundos sera escolhido o 2B"
if errorlevel 4 exit /b 1
if not errorlevel 1 exit /b 1
set "OPCAO=%errorlevel%"
set "MODELO=qwen3.5:2b"
if "%OPCAO%"=="2" set "MODELO=qwen3.5:4b"
if "%OPCAO%"=="3" set "MODELO=qwen3.5:9b"
echo Baixando %MODELO%. O download tem alguns GB.
ollama pull %MODELO%
if errorlevel 1 (
  echo.
  echo Nao consegui baixar o modelo. Confira sua internet e tente novamente.
  pause
  exit /b 1
)
echo.
echo Tudo pronto! Abra a Aurora e selecione %MODELO% em Configuracoes.
pause
exit /b 0

:manual
echo.
echo Nao foi possivel instalar automaticamente.
echo Instale o Ollama em https://ollama.com/download/windows
 echo Depois abra o Ollama e execute novamente este arquivo.
pause
exit /b 1
