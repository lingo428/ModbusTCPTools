# ModbusTCPTools Offline Build Script
# Creates a complete offline package with all dependencies
# Usage: .\build_offline.ps1 [-Version "1.0.0"]

param(
    [string]$Version = "1.0.0"
)

$PROJECT_ROOT = $PSScriptRoot
$OUTPUT_DIR = Join-Path $PROJECT_ROOT "release"
$OUTPUT_NAME = "ModbusTCPTools_v${Version}_offline"

Write-Host "==========================================="
Write-Host "   ModbusTCPTools Offline Package Builder"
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
Write-Host "`n[1/5] Building frontend..."
Push-Location (Join-Path $PROJECT_ROOT "frontend")
npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Host "Frontend build failed!" -ForegroundColor Red
    Pop-Location
    exit 1
}
Pop-Location
Write-Host "Frontend build complete" -ForegroundColor Green

# Copy backend files WITH node_modules
Write-Host "`n[2/5] Copying backend (with dependencies)..."
$BACKEND_DEST = Join-Path $PACKAGE_DIR "backend"
New-Item -ItemType Directory -Path $BACKEND_DEST -Force | Out-Null

# Copy all JS files
Copy-Item (Join-Path $PROJECT_ROOT "backend\*.js") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\package.json") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\package-lock.json") -Destination $BACKEND_DEST
Copy-Item (Join-Path $PROJECT_ROOT "backend\.env.example") -Destination $BACKEND_DEST

# Copy node_modules (this is the key for offline deployment)
Write-Host "   Copying node_modules (this may take a while)..."
$NODE_MODULES_SRC = Join-Path $PROJECT_ROOT "backend\node_modules"
if (Test-Path $NODE_MODULES_SRC) {
    Copy-Item $NODE_MODULES_SRC -Destination $BACKEND_DEST -Recurse
    Write-Host "   node_modules copied" -ForegroundColor Green
}
else {
    Write-Host "   Warning: node_modules not found, running npm install first..." -ForegroundColor Yellow
    Push-Location (Join-Path $PROJECT_ROOT "backend")
    npm install
    Pop-Location
    Copy-Item $NODE_MODULES_SRC -Destination $BACKEND_DEST -Recurse
}

Write-Host "Backend files copied" -ForegroundColor Green

# Copy frontend build output
Write-Host "`n[3/5] Copying frontend build output..."
$FRONTEND_DEST = Join-Path $PACKAGE_DIR "frontend"
New-Item -ItemType Directory -Path $FRONTEND_DEST -Force | Out-Null

$DIST_SRC = Join-Path $PROJECT_ROOT "frontend\dist"
if (Test-Path $DIST_SRC) {
    Copy-Item $DIST_SRC -Destination $FRONTEND_DEST -Recurse
    Write-Host "Frontend output copied" -ForegroundColor Green
}

# Copy operation scripts
Write-Host "`n[4/5] Copying operation scripts..."
Copy-Item (Join-Path $PROJECT_ROOT "ops.ps1") -Destination $PACKAGE_DIR
Copy-Item (Join-Path $PROJECT_ROOT "run_ops.bat") -Destination $PACKAGE_DIR

# Create offline README
$readmePath = Join-Path $PACKAGE_DIR "README_OFFLINE.md"
$readmeLines = @(
    "# ModbusTCP Tools v$Version (Offline Package)",
    "",
    "## Prerequisites",
    "",
    "This package includes all dependencies. You only need:",
    "",
    "- **Node.js 18.x+** (download from https://nodejs.org/)",
    "  - Recommended: node-v18.20.5-x64.msi or later LTS version",
    "",
    "## Quick Start (No Internet Required)",
    "",
    "### 1. Install Node.js",
    "Run the Node.js installer (prepare it beforehand from a machine with internet)",
    "",
    "### 2. Configure environment",
    "``````powershell",
    "cd backend",
    "copy .env.example .env",
    "# Edit .env if needed",
    "``````",
    "",
    "### 3. Start services",
    "``````powershell",
    ".\run_ops.bat",
    "# Select option 1 to start all services",
    "``````",
    "",
    "### 4. Access application",
    "- Frontend: http://localhost:5178 (dev mode)",
    "- Backend API: http://localhost:3000/api",
    "",
    "## Notes",
    "",
    "- NO npm install needed - all dependencies are included",
    "- Default ports: Backend=3000, Frontend=5178, PLC Simulator=502"
)
$readmeLines | Out-File -FilePath $readmePath -Encoding UTF8

Write-Host "Scripts and docs copied" -ForegroundColor Green

# Create zip package
Write-Host "`n[5/5] Creating zip package..."
$ZIP_PATH = Join-Path $OUTPUT_DIR "$OUTPUT_NAME.zip"
if (Test-Path $ZIP_PATH) {
    Remove-Item $ZIP_PATH -Force
}
Compress-Archive -Path "$PACKAGE_DIR\*" -DestinationPath $ZIP_PATH -CompressionLevel Optimal

# Get file size
$zipSize = (Get-Item $ZIP_PATH).Length / 1MB
$zipSizeStr = "{0:N2} MB" -f $zipSize

Write-Host "`n==========================================="
Write-Host "   Offline package created!"
Write-Host "   Output: $ZIP_PATH"
Write-Host "   Size: $zipSizeStr"
Write-Host "==========================================="
Write-Host ""
Write-Host "To deploy on offline machine:" -ForegroundColor Cyan
Write-Host "1. Install Node.js (prepare installer beforehand)"
Write-Host "2. Unzip this package"
Write-Host "3. Run: .\run_ops.bat"
Write-Host ""
