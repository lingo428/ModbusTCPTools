# ModbusTCPTools Build Script
# Usage: .\build.ps1 [-Version "1.0.0"] [-SkipFrontendBuild]

param(
    [string]$Version = "1.0.0",
    [switch]$SkipFrontendBuild
)

$PROJECT_ROOT = $PSScriptRoot
$OUTPUT_DIR = Join-Path $PROJECT_ROOT "release"
$OUTPUT_NAME = "ModbusTCPTools_v$Version"

Write-Host "==========================================="
Write-Host "   ModbusTCPTools Build Script"
Write-Host "   Version: $Version"
Write-Host "==========================================="

# Create output directory
if (-not (Test-Path $OUTPUT_DIR)) {
    New-Item -ItemType Directory -Path $OUTPUT_DIR -Force | Out-Null
}

$PACKAGE_DIR = Join-Path $OUTPUT_DIR $OUTPUT_NAME
if (Test-Path $PACKAGE_DIR) {
    Remove-Item -Recurse -Force $PACKAGE_DIR
}
New-Item -ItemType Directory -Path $PACKAGE_DIR -Force | Out-Null

# Build frontend
if (-not $SkipFrontendBuild) {
    Write-Host "`n[1/4] Building frontend..."
    Push-Location (Join-Path $PROJECT_ROOT "frontend")
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Frontend build failed!" -ForegroundColor Red
        Pop-Location
        exit 1
    }
    Pop-Location
    Write-Host "Frontend build complete" -ForegroundColor Green
}
else {
    Write-Host "`n[1/4] Skipping frontend build"
}

# Copy backend files
Write-Host "`n[2/4] Copying backend files..."
$BACKEND_DEST = Join-Path $PACKAGE_DIR "backend"
New-Item -ItemType Directory -Path $BACKEND_DEST -Force | Out-Null

Copy-Item (Join-Path $PROJECT_ROOT "backend\*.js") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\package.json") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\package-lock.json") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\.env.example") -Destination $BACKEND_DEST
# Create default .env file
Copy-Item (Join-Path $PROJECT_ROOT "backend\.env.example") -Destination (Join-Path $BACKEND_DEST ".env")

Write-Host "Backend files copied" -ForegroundColor Green

# Copy frontend build output
Write-Host "`n[3/4] Copying frontend build output..."
$FRONTEND_DEST = Join-Path $PACKAGE_DIR "frontend"
New-Item -ItemType Directory -Path $FRONTEND_DEST -Force | Out-Null

$DIST_SRC = Join-Path $PROJECT_ROOT "frontend\dist\*"
if (Test-Path $DIST_SRC) {
    Copy-Item $DIST_SRC -Destination $FRONTEND_DEST -Recurse
    Write-Host "Frontend output copied" -ForegroundColor Green
}
else {
    Write-Host "Warning: frontend dist directory not found, please build frontend first" -ForegroundColor Red
}

# Copy operation scripts
Write-Host "`n[4/4] Copying operation scripts..."
# Copy scripts folder (Loopback installer etc)
$SCRIPTS_DEST = Join-Path $PACKAGE_DIR "scripts"
if (Test-Path (Join-Path $PROJECT_ROOT "scripts")) {
    Copy-Item (Join-Path $PROJECT_ROOT "scripts") -Destination $PACKAGE_DIR -Recurse -Force
}

# Create One-Click Install Script (setup.bat)
$installBatPath = Join-Path $PACKAGE_DIR "setup.bat"
$installBatContent = @"
@echo off
chcp 65001
echo ==========================================
echo      ModbusTCP Tools Setup
echo ==========================================
echo.

echo [1/3] Checking Node.js...
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Node.js not found!
    echo Please install Node.js v18+: https://nodejs.org/
    echo After installation, please run this script again.
    pause
    exit
)
echo Node.js found.

echo.
echo [2/3] Installing dependencies...
cd backend
if not exist node_modules (
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] Installation failed!
        pause
        exit
    )
) else (
    echo Dependencies already installed.
)
cd ..

echo.
echo [3/3] Configuring environment...
cd backend
if not exist .env (
    copy .env.example .env
    echo Created .env file
)
cd ..

echo.
echo ==========================================
echo      Setup Complete!
echo ==========================================
echo.
echo Please run "start.bat" to launch.
echo.
pause
"@
$installBatContent | Out-File -FilePath $installBatPath -Encoding UTF8

# Create One-Click Run Script (start.bat)
$runBatPath = Join-Path $PACKAGE_DIR "start.bat"
$runBatContent = @"
@echo off
chcp 65001
echo Starting ModbusTCP Tools...

cd backend

:: Set default port
set PORT=3000

:: Read PORT from .env if it exists
if exist .env (
    for /f "tokens=1,2 delims==" %%a in (.env) do (
        if "%%a"=="PORT" set PORT=%%b
    )
)

echo Opening http://localhost:%PORT%
start "" http://localhost:%PORT%
call npm start

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Service failed to start!
    echo Common reasons:
    echo 1. Port is in use
    echo 2. Dependencies not installed - Run setup.bat first
    echo 3. Config error
)
pause
"@
$runBatContent | Out-File -FilePath $runBatPath -Encoding UTF8

# Create Robust Stop Script (stop.ps1)
$stopPs1Path = Join-Path $PACKAGE_DIR "stop.ps1"
$stopPs1Content = @'
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "      Stopping ModbusTCP Tools" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""

# 1. Determine Port
$port = 3000
$envPath = Join-Path $PSScriptRoot "backend\.env"

if (Test-Path $envPath) {
    Write-Host "Found config file. Reading..." -ForegroundColor Gray
    try {
        # Read as checking all lines, robust against encoding
        $content = Get-Content $envPath -Raw
        if ($content -match 'PORT\s*=\s*(\d+)') {
             $port = $matches[1]
             Write-Host "  [DEBUG] Found PORT config: $port" -ForegroundColor Green
        } else {
             # Fallback: Line by line with aggressive matching
             $lines = Get-Content $envPath
             foreach ($line in $lines) {
                 # Match "PORT=123" anywhere in the line, ignoring prefixes
                 if ($line -match 'PORT\s*=\s*(\d+)') {
                     $port = $matches[1]
                     Write-Host "  [DEBUG] Found PORT config (Line match): $port" -ForegroundColor Green
                     break
                 }
             }
        }
    } catch {
        Write-Host "  [ERROR] Failed to read .env file: $_" -ForegroundColor Red
    }
} else {
    Write-Host "  [WARN] .env file not found at: $envPath" -ForegroundColor Yellow
}
Write-Host "Target Port: $port" -ForegroundColor Gray

# 2. Find Process
Write-Host "Searching for process on port $port..." -NoNewline
try {
    $connections = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop
    $pids = $connections | Select-Object -ExpandProperty OwningProcess -Unique
    
    Write-Host " Found." -ForegroundColor Green
    
    foreach ($pid_num in $pids) {
        if ($pid_num -gt 0) {
            Write-Host "Stopping PID $pid_num... " -NoNewline
            try {
                Stop-Process -Id $pid_num -Force -ErrorAction Stop
                Write-Host "Success" -ForegroundColor Green
            } catch {
                Write-Host "Failed: $($_.Exception.Message)" -ForegroundColor Red
            }
        }
    }
} catch {
    Write-Host " No running service found." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Done." -ForegroundColor Cyan
Write-Host "Press any key to exit..." -ForegroundColor Gray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
'@
$stopPs1Content | Out-File -FilePath $stopPs1Path -Encoding UTF8

# Create UAC Wrapper (stop.bat)
$stopBatPath = Join-Path $PACKAGE_DIR "stop.bat"
$stopBatContent = @"
@echo off
setlocal EnableDelayedExpansion
chcp 65001
cls

:: Check Administrator Privileges
>nul 2>&1 "%SYSTEMROOT%\system32\cacls.exe" "%SYSTEMROOT%\system32\config\system"
if '%errorlevel%' NEQ '0' (
    echo [INFO] Requesting Administrator privileges to stop services...
    goto UACPrompt
) else ( goto gotAdmin )

:UACPrompt
    echo Set UAC = CreateObject^("Shell.Application"^) > "%temp%\getadmin.vbs"
    echo UAC.ShellExecute "%~s0", "", "", "runas", 1 >> "%temp%\getadmin.vbs"
    "%temp%\getadmin.vbs"
    exit /B

:gotAdmin
    if exist "%temp%\getadmin.vbs" ( del "%temp%\getadmin.vbs" )
    pushd "%CD%"
    CD /D "%~dp0"

:: Run the PowerShell script
echo [INFO] calling stop.ps1...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"

if %errorlevel% neq 0 (
    echo [ERROR] PowerShell script execution failed!
)
echo.
pause
"@
$stopBatContent | Out-File -FilePath $stopBatPath -Encoding UTF8

Write-Host "Scripts and batch files generated" -ForegroundColor Green
$readmePath = Join-Path $PACKAGE_DIR "README.md"
$readmeLines = @(
    "# ModbusTCP Tools v$Version",
    "",
    "## Quick Start",
    "",
    "### 1. Install backend dependencies",
    "``````powershell",
    "cd backend",
    "npm install",
    "``````",
    "",
    "### 2. Configure environment",
    "``````powershell",
    "cd backend",
    "copy .env.example .env",
    "``````",
    "",
    "### 3. Start services",
    "``````powershell",
    "# Option 1: Use operation script (recommended)",
    ".\run_ops.bat",
    "",
    "# Option 2: Manual start",
    "cd backend",
    "npm start",
    "``````",
    "",
    "### 4. Access application",
    "- Frontend: Deploy frontend/dist to a web server",
    "- Backend API: http://localhost:3000/api",
    "",
    "## Features",
    "",
    "- **Master Mode**: Read PLC data as Modbus Master",
    "- **Slave Mode**: PLC Simulator, Modbus TCP Slave",
    "- **Write Simulator**: Scheduled write tasks and PID controllers",
    "",
    "## Requirements",
    "",
    "- Node.js 18.x+",
    "- npm 9.x+"
)
$readmeLines | Out-File -FilePath $readmePath -Encoding UTF8

Write-Host "Operation scripts and docs copied" -ForegroundColor Green

# Create zip package
Write-Host "`n[Done] Creating zip package..."
$ZIP_PATH = Join-Path $OUTPUT_DIR "$OUTPUT_NAME.zip"
if (Test-Path $ZIP_PATH) {
    Remove-Item $ZIP_PATH -Force
}
Compress-Archive -Path "$PACKAGE_DIR\*" -DestinationPath $ZIP_PATH

Write-Host "`n==========================================="
Write-Host "   Build complete!"
Write-Host "   Output: $OUTPUT_DIR"
Write-Host "   Package: $ZIP_PATH"
Write-Host "==========================================="
