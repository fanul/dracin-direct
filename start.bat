@echo off
setlocal
cd /d "%~dp0"

set PORT=3232
set DB_DRIVER=nosql-vector
set NOSQL_VECTOR_DIR=%~dp0.data\nosql-vector

if not exist "node_modules" (
  echo [dracin-direct] node_modules belum ada, menjalankan npm install...
  call npm install
  if errorlevel 1 (
    echo [dracin-direct] npm install gagal.
    pause
    exit /b 1
  )
)

echo ==================================================
echo   dracin-direct (Development Mode)
echo   URL       : http://localhost:%PORT%
echo   Database  : %DB_DRIVER% (%NOSQL_VECTOR_DIR%)
echo ==================================================
echo.

call npx next dev -p %PORT%
if errorlevel 1 (
  echo.
  echo [dracin-direct] Server berhenti dengan error.
  pause
  exit /b 1
)
