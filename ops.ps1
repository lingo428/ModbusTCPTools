
# Allow script execution
# Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

$BACKEND_PORT = 3000
$FRONTEND_PORT = 5178
$PROJECT_ROOT = $PSScriptRoot

function Show-Menu {
    Clear-Host
    Write-Host "==========================================" -ForegroundColor Cyan
    Write-Host "      ModbusTCPTools Operations Menu" -ForegroundColor Cyan
    Write-Host "==========================================" -ForegroundColor Cyan
    Write-Host "1. Start All Services"
    Write-Host "2. Stop All Services"
    Write-Host "3. Restart All Services"
    Write-Host "4. Check Status"
    Write-Host "Q. Quit"
    Write-Host "==========================================" -ForegroundColor Cyan
}

function Get-ProcessIdByPort {
    param([int]$port)
    try {
        # Only check for LISTENING ports to identify the server process
        $connection = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        # If multiple listeners (unlikely for TCP but possible for dual stack), take the first one
        if ($connection) {
            if ($connection -is [array]) {
                return $connection[0].OwningProcess
            }
            return $connection.OwningProcess
        }
    }
    catch {
        # Fallback
    }
    return $null
}

function Start-Services {
    Write-Host "`n[Starting Services]..." -ForegroundColor Yellow
    
    # Check if already running
    $backendPid = Get-ProcessIdByPort $BACKEND_PORT
    if ($backendPid) {
        Write-Host "Backend Service (Port $BACKEND_PORT) is already running (PID: $backendPid)." -ForegroundColor Red
    }
    else {
        Write-Host "Starting Backend Service..." -ForegroundColor Green
        $backendPath = Join-Path $PROJECT_ROOT "backend"
        Start-Process powershell -ArgumentList "-NoExit", "-Command", "& {Set-Location '$backendPath'; Write-Host 'Backend Service Running...'; node index.js}" -WindowStyle Normal
    }

    $frontendPid = Get-ProcessIdByPort $FRONTEND_PORT
    if ($frontendPid) {
        Write-Host "Frontend Service (Port $FRONTEND_PORT) is already running (PID: $frontendPid)." -ForegroundColor Red
    }
    else {
        Write-Host "Starting Frontend Service..." -ForegroundColor Green
        $frontendPath = Join-Path $PROJECT_ROOT "frontend"
        Start-Process powershell -ArgumentList "-NoExit", "-Command", "& {Set-Location '$frontendPath'; Write-Host 'Frontend Service Running...'; npm run dev}" -WindowStyle Normal
    }
    
    Write-Host "Start commands sent."
    Start-Sleep -Seconds 2
}

function Stop-Services {
    Write-Host "`n[Stopping Services]..." -ForegroundColor Yellow

    # Stop Backend
    $backendPid = Get-ProcessIdByPort $BACKEND_PORT
    if ($backendPid) {
        Write-Host "Stopping Backend Service (PID: $backendPid)..."
        Stop-Process -Id $backendPid -Force -ErrorAction SilentlyContinue
        Write-Host "Backend stopped." -ForegroundColor Green
    }
    else {
        Write-Host "Backend Service not running." -ForegroundColor DarkGray
    }

    # Stop Frontend
    $frontendPid = Get-ProcessIdByPort $FRONTEND_PORT
    if ($frontendPid) {
        Write-Host "Stopping Frontend Service (PID: $frontendPid)..."
        Stop-Process -Id $frontendPid -Force -ErrorAction SilentlyContinue
        Write-Host "Frontend stopped." -ForegroundColor Green
    }
    else {
        Write-Host "Frontend Service not running." -ForegroundColor DarkGray
    }
    
    Start-Sleep -Seconds 2
}

function Check-Status {
    Write-Host "`n[Service Status Check]..." -ForegroundColor Yellow
    
    $backendPid = Get-ProcessIdByPort $BACKEND_PORT
    if ($backendPid) {
        Write-Host "● Backend Service: RUNNING (PID: $backendPid, Port: $BACKEND_PORT)" -ForegroundColor Green
    }
    else {
        Write-Host "○ Backend Service: STOPPED" -ForegroundColor Red
    }

    $frontendPid = Get-ProcessIdByPort $FRONTEND_PORT
    if ($frontendPid) {
        Write-Host "● Frontend Service: RUNNING (PID: $frontendPid, Port: $FRONTEND_PORT)" -ForegroundColor Green
    }
    else {
        Write-Host "○ Frontend Service: STOPPED" -ForegroundColor Red
    }
    
    Write-Host "`nPress Enter to continue..."
    Read-Host
}

# Main Execution Block
try {
    do {
        Show-Menu
        $choice = Read-Host "Enter Option"
        
        switch ($choice) {
            '1' { Start-Services }
            '2' { Stop-Services }
            '3' { Stop-Services; Start-Services }
            '4' { Check-Status }
            'Q' { exit }
            'q' { exit }
            default { Write-Host "Invalid option." -ForegroundColor Red; Start-Sleep -Seconds 1 }
        }
    } while ($true)
}
catch {
    Write-Host "Fatal Error:" -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host $_.ScriptStackTrace -ForegroundColor DarkRed
    Write-Host "Press Enter to exit..."
    Read-Host
}
