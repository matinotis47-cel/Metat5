param([string]$InstanceRoot = "C:\MT5Instances")

Get-ChildItem -Directory $InstanceRoot -ErrorAction SilentlyContinue | ForEach-Object {
  $lock = Join-Path $_.FullName "session.lock"
  $running = $false
  if (Test-Path $lock) {
    $pidVal = Get-Content $lock -ErrorAction SilentlyContinue
    if ($pidVal -and (Get-Process -Id $pidVal -ErrorAction SilentlyContinue)) {
      $running = $true
    }
  }
  [PSCustomObject]@{
    InstanceId = $_.Name
    LockExists = (Test-Path $lock)
    Running    = $running
  }
}
