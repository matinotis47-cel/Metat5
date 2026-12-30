param(
  [Parameter(Mandatory=$true)][string]$InstanceId,
  [Parameter(Mandatory=$true)][string]$AccountLogin,
  [Parameter(Mandatory=$true)][string]$BrokerServer,
  [string]$Mt5SourceExe = "C:\Program Files\MetaTrader 5\terminal64.exe",
  [string]$InstanceRoot = "C:\MT5Instances"
)

$ErrorActionPreference = "Stop"
$InstanceDir = Join-Path $InstanceRoot $InstanceId
New-Item -ItemType Directory -Force -Path $InstanceDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstanceDir "MQL5\Experts") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstanceDir "MQL5\Include") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstanceDir "MQL5\Presets") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstanceDir "config") | Out-Null

$EaSourceDir = Resolve-Path (Join-Path $PSScriptRoot "..\..\mt5-ea")
Copy-Item -Path (Join-Path $EaSourceDir "Experts\XMT_Configurable_EA.mq5") -Destination (Join-Path $InstanceDir "MQL5\Experts\") -Force
Copy-Item -Path (Join-Path $EaSourceDir "Include\*") -Destination (Join-Path $InstanceDir "MQL5\Include\") -Recurse -Force
Copy-Item -Path (Join-Path $EaSourceDir "Presets\*") -Destination (Join-Path $InstanceDir "MQL5\Presets\") -Force

Write-Host "Provisioned isolated MT5 instance $InstanceId for login $AccountLogin on $BrokerServer at $InstanceDir"
