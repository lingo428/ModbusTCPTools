param(
    [Parameter(Mandatory=$true)]
    [string]$IP,
    [string]$Mask = "255.255.255.0"
)

$loopback = Get-NetAdapter | Where-Object { 
    $_.InterfaceDescription -like '*Loopback*' -or 
    $_.InterfaceDescription -like '*KM-TEST*'
} | Select-Object -First 1

if (-not $loopback) {
    Write-Host "ERROR: No Loopback adapter found" -ForegroundColor Red
    exit 1
}

$adapterName = $loopback.Name
Write-Host "Found adapter: $adapterName" -ForegroundColor Cyan
netsh interface ip add address "$adapterName" $IP $Mask

if ($LASTEXITCODE -eq 0) {
    Write-Host "SUCCESS: Added $IP to $adapterName" -ForegroundColor Green
} else {
    Write-Host "ERROR: Failed (IP may already exist)" -ForegroundColor Red
}
pause
