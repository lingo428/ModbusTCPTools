# ===============================================
# 虚拟IP配置脚本
# 用于在Windows网卡上添加或删除虚拟IP地址
# ===============================================
# 使用方法:
#   添加IP: .\add_virtual_ip.ps1 -Action add -InterfaceName "以太网" -IP "192.168.1.100" -Mask "255.255.255.0"
#   删除IP: .\add_virtual_ip.ps1 -Action remove -InterfaceName "以太网" -IP "192.168.1.100"
#   列出接口: .\add_virtual_ip.ps1 -Action list
# ===============================================

param(
    [string]$Action = "list",  # add, remove, list
    [string]$InterfaceName = "",
    [string]$IP = "",
    [string]$Mask = "255.255.255.0"
)

# 检查管理员权限
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$isAdmin = $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin -and $Action -ne "list") {
    Write-Host "⚠️ 此操作需要管理员权限，正在请求提升权限..." -ForegroundColor Yellow
    $scriptPath = $MyInvocation.MyCommand.Path
    $arguments = "-Action $Action"
    if ($InterfaceName) { $arguments += " -InterfaceName `"$InterfaceName`"" }
    if ($IP) { $arguments += " -IP `"$IP`"" }
    if ($Mask) { $arguments += " -Mask `"$Mask`"" }
    
    Start-Process powershell -Verb RunAs -ArgumentList "-File `"$scriptPath`" $arguments"
    exit
}

function Show-NetworkInterfaces {
    Write-Host "`n📡 当前网络接口列表:" -ForegroundColor Cyan
    Write-Host "=" * 60
    
    $interfaces = Get-NetIPAddress -AddressFamily IPv4 | Select-Object InterfaceAlias, IPAddress, PrefixLength
    $interfaces | ForEach-Object {
        $name = $_.InterfaceAlias
        $ip = $_.IPAddress
        $prefix = $_.PrefixLength
        Write-Host "  $name" -ForegroundColor Green -NoNewline
        Write-Host " → $ip/$prefix"
    }
    Write-Host "=" * 60
}

function Add-VirtualIP {
    param($Interface, $IPAddress, $SubnetMask)
    
    if (-not $Interface -or -not $IPAddress) {
        Write-Host "❌ 错误: 请指定 InterfaceName 和 IP 参数" -ForegroundColor Red
        Write-Host "   示例: .\add_virtual_ip.ps1 -Action add -InterfaceName `"以太网`" -IP `"192.168.1.100`"" -ForegroundColor Yellow
        return
    }
    
    Write-Host "`n➕ 正在添加虚拟IP..." -ForegroundColor Cyan
    Write-Host "   接口: $Interface"
    Write-Host "   IP地址: $IPAddress"
    Write-Host "   子网掩码: $SubnetMask"
    
    try {
        netsh interface ip add address "$Interface" $IPAddress $SubnetMask
        if ($LASTEXITCODE -eq 0) {
            Write-Host "✅ 成功添加 $IPAddress 到 $Interface" -ForegroundColor Green
        }
        else {
            Write-Host "❌ 添加失败，请检查接口名称是否正确" -ForegroundColor Red
        }
    }
    catch {
        Write-Host "❌ 添加失败: $_" -ForegroundColor Red
    }
    
    Show-NetworkInterfaces
}

function Remove-VirtualIP {
    param($Interface, $IPAddress)
    
    if (-not $Interface -or -not $IPAddress) {
        Write-Host "❌ 错误: 请指定 InterfaceName 和 IP 参数" -ForegroundColor Red
        Write-Host "   示例: .\add_virtual_ip.ps1 -Action remove -InterfaceName `"以太网`" -IP `"192.168.1.100`"" -ForegroundColor Yellow
        return
    }
    
    Write-Host "`n➖ 正在删除虚拟IP..." -ForegroundColor Cyan
    Write-Host "   接口: $Interface"
    Write-Host "   IP地址: $IPAddress"
    
    try {
        netsh interface ip delete address "$Interface" $IPAddress
        if ($LASTEXITCODE -eq 0) {
            Write-Host "✅ 成功从 $Interface 删除 $IPAddress" -ForegroundColor Green
        }
        else {
            Write-Host "❌ 删除失败，请检查IP地址是否存在" -ForegroundColor Red
        }
    }
    catch {
        Write-Host "❌ 删除失败: $_" -ForegroundColor Red
    }
    
    Show-NetworkInterfaces
}

# 主逻辑
switch ($Action.ToLower()) {
    "list" {
        Show-NetworkInterfaces
    }
    "add" {
        Add-VirtualIP -Interface $InterfaceName -IPAddress $IP -SubnetMask $Mask
    }
    "remove" {
        Remove-VirtualIP -Interface $InterfaceName -IPAddress $IP
    }
    default {
        Write-Host "❌ 未知操作: $Action" -ForegroundColor Red
        Write-Host "   可用操作: list, add, remove" -ForegroundColor Yellow
    }
}

Write-Host "`n按任意键退出..." -ForegroundColor Gray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
