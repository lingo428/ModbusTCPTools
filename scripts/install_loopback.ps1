# install_loopback.ps1
# Auto-install Microsoft KM-TEST Loopback Adapter
# Must run as Administrator

$ErrorActionPreference = 'Stop'

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  Loopback Adapter Auto-Installation   " -ForegroundColor Cyan  
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Check if already installed
$existing = Get-NetAdapter | Where-Object { 
    $_.InterfaceDescription -like '*Loopback*' -or 
    $_.InterfaceDescription -like '*KM-TEST*'
}

if ($existing) {
    Write-Host "Loopback Adapter already installed: $($existing.Name)" -ForegroundColor Green
    Write-Host "InterfaceDescription: $($existing.InterfaceDescription)" -ForegroundColor Gray
    pause
    exit 0
}

Write-Host "Installing Microsoft KM-TEST Loopback Adapter..." -ForegroundColor Yellow
Write-Host ""

# Method 1: Use pnputil with netloop.inf
$infPath = "$env:windir\inf\netloop.inf"

if (Test-Path $infPath) {
    Write-Host "Found driver: $infPath" -ForegroundColor Gray
    
    try {
        # Add and install the driver
        $result = pnputil /add-driver $infPath /install 2>&1
        Write-Host $result
        
        # Wait for device to be created
        Start-Sleep -Seconds 2
        
        # Verify installation
        $newAdapter = Get-NetAdapter | Where-Object { 
            $_.InterfaceDescription -like '*Loopback*' -or 
            $_.InterfaceDescription -like '*KM-TEST*'
        }
        
        if ($newAdapter) {
            Write-Host ""
            Write-Host "SUCCESS: Loopback Adapter installed!" -ForegroundColor Green
            Write-Host "Name: $($newAdapter.Name)" -ForegroundColor Cyan
            Write-Host "Description: $($newAdapter.InterfaceDescription)" -ForegroundColor Gray
        }
        else {
            Write-Host ""
            Write-Host "Driver added but adapter not detected." -ForegroundColor Yellow
            Write-Host "Please install manually via Device Manager:" -ForegroundColor Yellow
            Write-Host "  1. Open Device Manager (Win+X -> Device Manager)" -ForegroundColor White
            Write-Host "  2. Action -> Add legacy hardware" -ForegroundColor White
            Write-Host "  3. Select 'Install hardware manually'" -ForegroundColor White
            Write-Host "  4. Network adapters -> Microsoft -> KM-TEST Loopback Adapter" -ForegroundColor White
        }
    }
    catch {
        Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host ""
        Write-Host "Please install manually via Device Manager." -ForegroundColor Yellow
    }
}
else {
    Write-Host "ERROR: netloop.inf not found at $infPath" -ForegroundColor Red
    Write-Host "Please install manually via Device Manager." -ForegroundColor Yellow
}

Write-Host ""
pause
