param(
  [Parameter(Mandatory=$true)][string]$InstanceId,
  [string]$InstanceRoot = "C:\MT5Instances",
  [string]$MetaEditorExe = "C:\Program Files\MetaTrader 5\metaeditor64.exe"
)

$ErrorActionPreference = "Stop"
$InstanceDir = Join-Path $InstanceRoot $InstanceId
$Mq5Path = Join-Path $InstanceDir "MQL5\Experts\XMT_Configurable_EA.mq5"

if (Test-Path $MetaEditorExe) {
  & $MetaEditorExe "/compile:$Mq5Path" "/portable"
  Write-Host "Compiled XMT_Configurable_EA.mq5 for instance $InstanceId"
} else {
  Write-Warning "MetaEditor not found at $MetaEditorExe; copy precompiled XMT_Configurable_EA.ex5 into $InstanceDir\MQL5\Experts\"
}
