@echo off
rem ===================================================================
rem  prune-local.cmd - Windows wrapper for tools/prune-local.sh
rem
rem  Why a wrapper instead of putting the whole command into schtasks:
rem    schtasks /tr needs a single quoted string; nested quotes for the
rem    bash path and the -c payload break in several Windows versions,
rem    silently (task exits 0 having run nothing). A .cmd has no quoting
rem    problem and owns the log redirect.
rem
rem  Two things the task environment lacks compared to an interactive
rem  WorkBuddy shell, both of which broke the first real run:
rem    - bash: no C:\Program Files\Git on this machine, only PortableGit
rem    - node: hexo lives under node_modules, but `node` itself was only
rem      on PATH inside WorkBuddy -> `node: command not found` -> exit 127
rem  Both are discovered here, newest version dir first, and injected
rem  into PATH before bash starts.
rem
rem  Usage:
rem    prune-local.cmd                 -> --clean --build
rem    prune-local.cmd --dry-run       -> dry run, nothing touched
rem    prune-local.cmd --clean         -> git hygiene + hexo clean only
rem
rem  Env overrides: EXIA_BASH, EXIA_NODE (full path to the exe)
rem  Log: .workbuddy\logs\prune-YYYYMMDD-HHMMSS.log  (keeps last 8)
rem  Exit: forwards the shell exit code so Task Scheduler reports truth.
rem        2 = repo not reachable, 3 = no bash found, 127 = node missing
rem ===================================================================
setlocal EnableDelayedExpansion

set "REPO=%~dp0.."
for %%I in ("%REPO%") do set "REPO=%%~fI"
set "LOGDIR=%REPO%\.workbuddy\logs"

if "%~1"=="" (
  set "ARGS=--clean --build"
) else (
  set "ARGS=%*"
)

if not exist "%LOGDIR%" mkdir "%LOGDIR%" 2>nul

rem ---- locate bash -------------------------------------------------
set "BASH="
if defined EXIA_BASH if exist "%EXIA_BASH%" set "BASH=%EXIA_BASH%"

if not defined BASH (
  for /f "delims=" %%i in ('where bash 2^>nul') do (
    set "BASH=%%i"
    goto :got_bash
  )
)

if not defined BASH (
  for /f "delims=" %%d in ('dir /b /o-d /a:d "%USERPROFILE%\.workbuddy\binaries\PortableGit\versions" 2^>nul') do (
    if exist "%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\%%d\bin\bash.exe" (
      set "BASH=%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\%%d\bin\bash.exe"
      goto :got_bash
    )
  )
)

if not defined BASH (
  if exist "%ProgramFiles%\Git\bin\bash.exe" set "BASH=%ProgramFiles%\Git\bin\bash.exe"
)

:got_bash

rem ---- locate node, then prepend its dir to PATH -------------------
rem Not fatal by itself: git hygiene does not need node. tools/prune-local.sh
rem exits 4 with a clear message if --clean/--build is requested without it.
set "NODE_EXE="
if defined EXIA_NODE if exist "%EXIA_NODE%" set "NODE_EXE=%EXIA_NODE%"

if not defined NODE_EXE (
  for /f "delims=" %%i in ('where node 2^>nul') do (
    set "NODE_EXE=%%i"
    goto :got_node
  )
)

if not defined NODE_EXE (
  for /f "delims=" %%d in ('dir /b /o-d /a:d "%USERPROFILE%\.workbuddy\binaries\node\versions" 2^>nul') do (
    if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\%%d\node.exe" (
      set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\%%d\node.exe"
      goto :got_node
    )
  )
)

if not defined NODE_EXE (
  if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
)

:got_node
if defined NODE_EXE (
  for %%I in ("%NODE_EXE%") do set "NODE_DIR=%%~dpI"
  set "PATH=!NODE_DIR!;!PATH!"
)

rem ---- log file ----------------------------------------------------
rem Timestamp: powershell is slower than %DATE% but locale-stable.
set "TS="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"`) do set "TS=%%i"
if "%TS%"=="" set "TS=unknown"
set "LOG=%LOGDIR%\prune-%TS%.log"

echo [%TS%] cwd=%REPO% args=%ARGS% > "%LOG%"

if not defined BASH (
  echo [%TS%] FATAL: bash.exe not found >> "%LOG%"
  echo bash.exe not found. Set EXIA_BASH to a bash.exe path and retry.
  exit /b 3
)
echo [%TS%] bash=%BASH% >> "%LOG%"
if defined NODE_EXE (
  echo [%TS%] node=%NODE_EXE% >> "%LOG%"
) else (
  echo [%TS%] node=NOT FOUND >> "%LOG%"
)

pushd "%REPO%" || (
  echo [%TS%] FATAL: cannot enter %REPO% >> "%LOG%"
  echo cannot enter "%REPO%"
  exit /b 2
)

rem LC_ALL forces one encoding regardless of what the task environment
rem inherited; without it the same log came out as GBK bytes under the
rem scheduler and UTF-8 in an interactive shell, so readers had to guess.
set "LC_ALL=C.UTF-8"
set "LANG=C.UTF-8"

"%BASH%" tools/prune-local.sh %ARGS% >> "%LOG%" 2>&1
set "RC=%ERRORLEVEL%"

popd
echo [%TS%] exit=%RC% >> "%LOG%"

rem --- rotate: keep newest 8 logs ---
for /f "skip=8 delims=" %%f in ('dir /b /o-d "%LOGDIR%\prune-*.log" 2^>nul') do (
  del /q "%LOGDIR%\%%f" 2>nul
)

exit /b %RC%
