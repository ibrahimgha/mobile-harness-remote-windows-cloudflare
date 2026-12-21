$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
# Execute the real decision logic with no process, filesystem or service actions.
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
  (Join-Path $PSScriptRoot 'service.ps1'), [ref]$null, [ref]$errors)
if ($errors) { throw $errors[0] }
foreach ($name in 'Test-WorkerRestartBlock','Start-Remote') {
  $fn = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name}, $true)
  . ([scriptblock]::Create($fn.Extent.Text))
}
$AppPidFile = $TunnelPidFile = $LogDir = $ServerEntry = $CloudflaredConfig = $TunnelName = $PublicHost = 'fixture'
function Ensure-Directories {}
function Enable-Remote {}
function Ensure-Build {}
function Sync-ProjectControlToken {}
function Resolve-ManagedPid { if ($args -contains 'app') { 123 } else { 124 } }
function Test-ManagedPid { ($args -contains 'app') -or $tunnel }
function Get-PidAgeSeconds { 90 }
function Test-LocalHealth { $false }
function Test-PublicHealth { throw 'Do not blame the tunnel for a failed origin' }
function Write-ServiceLog {}
function Start-Sleep {}
function Get-NodeExe { 'node' }
function Get-CloudflaredExe { 'cloudflared' }
function Stop-PidFile { $script:actions += 'stop' }
function Start-ManagedProcess { param($Kind) $script:actions += $Kind }
function Get-CimInstance {
  param($Filter)
  if ($Filter -ne "ParentProcessId = 123 AND Name = 'codex.exe'") { throw 'Wrong worker filter' }
  if ($worker -eq 'unknown') { throw 'CIM unavailable' }
  if ($worker -eq 'live') { [pscustomobject]@{ProcessId=456} }
}
foreach ($worker in 'none','live','unknown') {
  foreach ($tunnel in $true,$false) {
    $script:actions = @()
    Start-Remote
    $expected = if ($worker -eq 'none') { 'stop,app,tunnel' } elseif ($tunnel) { '' } else { 'tunnel' }
    if (($script:actions -join ',') -ne $expected) { throw "Unexpected actions: $worker $tunnel $script:actions" }
  }
}
Write-Host 'PASS: idle restart, live worker protection, failed discovery and independent tunnel startup'
