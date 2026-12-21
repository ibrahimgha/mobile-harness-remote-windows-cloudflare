param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("install", "uninstall", "start", "watchdog", "stop", "restart", "status")]
  [string]$Command
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $ProjectRoot ".runtime"
$LogDir = Join-Path $ProjectRoot "logs"
$AppPidFile = Join-Path $RuntimeDir "codex-window-remote-app.pid"
$TunnelPidFile = Join-Path $RuntimeDir "codex-window-remote-tunnel.pid"
$DisabledFlag = Join-Path $RuntimeDir "codex-window-remote.disabled"
$TaskName = "CodexWindowRemote"
$StartupCmd = Join-Path ([Environment]::GetFolderPath("Startup")) "CodexWindowRemote.cmd"
$TunnelName = "mobile-harness-remote-windows-cloudflare-ibrahim-hp"
$PublicHost = "mobile-harness-remote-windows-cloudflare-ibrahim-hp.bit68-infra.com"
$CloudflaredConfig = Join-Path $ProjectRoot "ops\cloudflared.yml"
$ServerEntry = Join-Path $ProjectRoot "dist-server\server\index.js"
$ClientEntry = Join-Path $ProjectRoot "dist\index.html"
$WatchdogScript = Join-Path $PSScriptRoot "watchdog.vbs"
$ServiceLog = Join-Path $LogDir "service-events.log"
$ServiceMutexName = "Global\CodexWindowRemote-$TaskName"

function Ensure-Directories {
  New-Item -ItemType Directory -Force -Path $RuntimeDir, $LogDir | Out-Null
}

function Write-ServiceLog {
  param([string]$Message)

  try {
    Ensure-Directories
    $timestamp = Get-Date -Format "o"
    $line = "$timestamp $Message"
    $bytes = [System.Text.Encoding]::UTF8.GetBytes("$line`r`n")

    for ($attempt = 1; $attempt -le 5; $attempt++) {
      try {
        $stream = [System.IO.File]::Open($ServiceLog, [System.IO.FileMode]::Append, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite)
        try {
          $stream.Write($bytes, 0, $bytes.Length)
        } finally {
          $stream.Dispose()
        }
        return
      } catch {
        if ($attempt -eq 5) {
          return
        }
        Start-Sleep -Milliseconds (100 * $attempt)
      }
    }
  } catch {
    return
  }
}

function Sync-ProjectControlToken {
  $envPath = Join-Path $ProjectRoot ".env"
  if (-not (Test-Path -LiteralPath $envPath)) {
    Remove-Item Env:CONTROL_TOKEN -ErrorAction SilentlyContinue
    return
  }

  $line = Get-Content -LiteralPath $envPath |
    Where-Object { $_ -match "^\s*CONTROL_TOKEN\s*=" } |
    Select-Object -Last 1

  if ([string]::IsNullOrWhiteSpace($line)) {
    Remove-Item Env:CONTROL_TOKEN -ErrorAction SilentlyContinue
    return
  }

  # dotenv preserves inherited variables by default. Make the project file
  # authoritative so token rotation survives service and watchdog restarts.
  $env:CONTROL_TOKEN = ($line -replace "^\s*CONTROL_TOKEN\s*=\s*", "").Trim().Trim('"').Trim("'")
}

function Join-CandidatePath {
  param(
    [AllowNull()]
    [string]$Base,
    [string]$Child
  )

  if ([string]::IsNullOrWhiteSpace($Base)) {
    return $null
  }

  return Join-Path $Base $Child
}

function Get-WinGetNodeCandidates {
  param([string]$BinaryName)

  $packageRoot = Join-CandidatePath -Base $env:LOCALAPPDATA -Child "Microsoft\WinGet\Packages"
  if (-not $packageRoot -or -not (Test-Path -LiteralPath $packageRoot)) {
    return @()
  }

  $packageDirs = Get-ChildItem -LiteralPath $packageRoot -Directory -Filter "OpenJS.NodeJS*" -ErrorAction SilentlyContinue
  foreach ($packageDir in $packageDirs) {
    $nodeDirs = Get-ChildItem -LiteralPath $packageDir.FullName -Directory -Filter "node-*-win-*" -ErrorAction SilentlyContinue
    foreach ($nodeDir in $nodeDirs) {
      Join-Path $nodeDir.FullName $BinaryName
    }
  }
}

function Get-CodexNodeCandidates {
  $codexBinRoot = Join-CandidatePath -Base $env:LOCALAPPDATA -Child "OpenAI\Codex\bin"
  if (-not $codexBinRoot -or -not (Test-Path -LiteralPath $codexBinRoot)) {
    return @()
  }

  Get-ChildItem -LiteralPath $codexBinRoot -Directory -ErrorAction SilentlyContinue |
    ForEach-Object {
      $candidate = Join-Path $_.FullName "node.exe"
      if (Test-Path -LiteralPath $candidate) {
        Get-Item -LiteralPath $candidate
      }
    } |
    Sort-Object LastWriteTime -Descending |
    ForEach-Object { $_.FullName }
}

function Resolve-Executable {
  param(
    [string]$DisplayName,
    [string[]]$Candidates
  )

  foreach ($candidate in $Candidates) {
    if ([string]::IsNullOrWhiteSpace($candidate)) {
      continue
    }

    $command = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($command) {
      if ($DisplayName -eq "node" -and $command.Source -like "*\WindowsApps\*") {
        Write-ServiceLog "Ignoring WindowsApps node alias $($command.Source)"
        continue
      }

      Write-ServiceLog "Resolved $DisplayName to $($command.Source)"
      return $command.Source
    }

    if (Test-Path -LiteralPath $candidate) {
      $resolved = (Resolve-Path -LiteralPath $candidate).Path
      Write-ServiceLog "Resolved $DisplayName to $resolved"
      return $resolved
    }
  }

  $searched = ($Candidates | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }) -join "; "
  Write-ServiceLog "Could not resolve $DisplayName. Searched: $searched"
  throw "$DisplayName executable was not found. Add it to PATH or install it in one of the expected locations."
}

function Get-NodeExe {
  $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
  $candidates = @(
    (Join-CandidatePath -Base $env:ProgramFiles -Child "nodejs\node.exe"),
    (Join-CandidatePath -Base $programFilesX86 -Child "nodejs\node.exe"),
    (Join-CandidatePath -Base $env:LOCALAPPDATA -Child "Programs\nodejs\node.exe")
  ) + @(Get-WinGetNodeCandidates -BinaryName "node.exe") + @(Get-CodexNodeCandidates) + @("node.exe")

  return Resolve-Executable -DisplayName "node" -Candidates $candidates
}

function Get-NpmCmd {
  $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
  $candidates = @(
    "npm.cmd",
    "npm.exe",
    (Join-CandidatePath -Base $env:ProgramFiles -Child "nodejs\npm.cmd"),
    (Join-CandidatePath -Base $programFilesX86 -Child "nodejs\npm.cmd"),
    (Join-CandidatePath -Base $env:LOCALAPPDATA -Child "Programs\nodejs\npm.cmd")
  ) + @(Get-WinGetNodeCandidates -BinaryName "npm.cmd")

  return Resolve-Executable -DisplayName "npm" -Candidates $candidates
}

function Get-CloudflaredExe {
  $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
  $candidates = @(
    "cloudflared.exe",
    (Join-CandidatePath -Base "C:\" -Child "cloudflared\cloudflared.exe"),
    (Join-CandidatePath -Base $env:ProgramFiles -Child "cloudflared\cloudflared.exe"),
    (Join-CandidatePath -Base $programFilesX86 -Child "cloudflared\cloudflared.exe"),
    (Join-CandidatePath -Base $env:LOCALAPPDATA -Child "cloudflared\cloudflared.exe"),
    (Join-CandidatePath -Base $env:USERPROFILE -Child ".cloudflared\cloudflared.exe")
  )

  return Resolve-Executable -DisplayName "cloudflared" -Candidates $candidates
}

function Test-WatchdogTaskInstalled {
  try {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($null -ne $task) {
      return $true
    }
  } catch {
    Write-ServiceLog "Get-ScheduledTask status check failed: $($_.Exception.Message)"
  }

  try {
    $null = & schtasks.exe /Query /TN $TaskName 2>$null
    return $LASTEXITCODE -eq 0
  } catch {
    Write-ServiceLog "schtasks.exe status check failed: $($_.Exception.Message)"
    return $false
  }
}

function Test-RemoteDisabled {
  return Test-Path -LiteralPath $DisabledFlag
}

function Disable-Remote {
  Ensure-Directories
  Set-Content -LiteralPath $DisabledFlag -Value (Get-Date -Format "o") -Encoding ascii
  Write-ServiceLog "Remote auto-start disabled"
}

function Enable-Remote {
  Remove-Item -LiteralPath $DisabledFlag -Force -ErrorAction SilentlyContinue
  Write-ServiceLog "Remote auto-start enabled"
}

function Update-WatchdogTaskSettings {
  try {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    $task.Settings.DisallowStartIfOnBatteries = $false
    $task.Settings.StopIfGoingOnBatteries = $false
    $task.Settings.StartWhenAvailable = $true
    $task.Settings.WakeToRun = $true
    $task.Settings.MultipleInstances = "IgnoreNew"
    $task.Settings.ExecutionTimeLimit = "PT5M"
    $task | Set-ScheduledTask | Out-Null
    Write-ServiceLog "Updated watchdog scheduled task settings $TaskName"
  } catch {
    Write-ServiceLog "Could not update watchdog task settings: $($_.Exception.Message)"
  }
}

function Read-Pids {
  param([string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) {
    return @()
  }

  $values = @(Get-Content -LiteralPath $Path -ErrorAction SilentlyContinue) |
    ForEach-Object { "$_".Trim() } |
    Where-Object { $_ }

  $processIds = @()
  foreach ($value in $values) {
    $processId = 0
    if ([int]::TryParse($value, [ref]$processId)) {
      $processIds += $processId
    } else {
      Write-ServiceLog "Ignoring invalid pid file entry '$value' in $Path"
    }
  }

  return $processIds
}

function Read-Pid {
  param([string]$Path)

  $processIds = @(Read-Pids -Path $Path)
  if ($processIds.Count -eq 0) {
    return $null
  }

  return [int]$processIds[-1]
}

function Test-Pid {
  param([Nullable[int]]$ProcessId)

  if ($null -eq $ProcessId) {
    return $false
  }

  return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Test-ManagedPid {
  param(
    [Nullable[int]]$ProcessId,
    [ValidateSet("app", "tunnel")]
    [string]$Kind
  )

  if ($null -eq $ProcessId) {
    return $false
  }

  try {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($null -eq $process) {
      return $false
    }

    $name = [string]$process.Name
    $commandLine = [string]$process.CommandLine
    if ($Kind -eq "app") {
      return $name.Equals("node.exe", [StringComparison]::OrdinalIgnoreCase) -and
        $commandLine.IndexOf($ServerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0
    }

    return $name.Equals("cloudflared.exe", [StringComparison]::OrdinalIgnoreCase) -and
      $commandLine.IndexOf($TunnelName, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $commandLine.IndexOf($CloudflaredConfig, [StringComparison]::OrdinalIgnoreCase) -ge 0
  } catch {
    return $false
  }
}

function Get-ManagedProcessIds {
  param(
    [ValidateSet("app", "tunnel")]
    [string]$Kind
  )

  $processName = if ($Kind -eq "app") { "node.exe" } else { "cloudflared.exe" }
  $processIds = @()

  try {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name = '$processName'" -ErrorAction Stop)
    foreach ($process in $processes) {
      $commandLine = [string]$process.CommandLine
      $matches = if ($Kind -eq "app") {
        $commandLine.IndexOf($ServerEntry, [StringComparison]::OrdinalIgnoreCase) -ge 0
      } else {
        $commandLine.IndexOf($TunnelName, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
          $commandLine.IndexOf($CloudflaredConfig, [StringComparison]::OrdinalIgnoreCase) -ge 0
      }

      if ($matches) {
        $processIds += [int]$process.ProcessId
      }
    }
  } catch {
    Write-ServiceLog "Could not discover managed $Kind processes: $($_.Exception.Message)"
  }

  return @($processIds | Sort-Object -Unique)
}

function Resolve-ManagedPid {
  param(
    [string]$Name,
    [string]$Path,
    [ValidateSet("app", "tunnel")]
    [string]$Kind
  )

  $trackedPid = Read-Pid -Path $Path
  $managedPids = @(Get-ManagedProcessIds -Kind $Kind)
  if ($Kind -eq "app") {
    # Do not let a stale PID file select a failed duplicate over the listener.
    $owner = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue |
      Select-Object -First 1 -ExpandProperty OwningProcess
    if ($owner -and $managedPids -contains $owner) {
      Set-Content -LiteralPath $Path -Value $owner -Encoding ascii
      return $owner
    }
    if ($owner) { return $null }
  }
  if ($managedPids.Count -eq 0) {
    Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    return $null
  }

  $selectedPid = if (
    $null -ne $trackedPid -and
    $managedPids -contains [int]$trackedPid
  ) {
    [int]$trackedPid
  } else {
    [int]$managedPids[0]
  }

  foreach ($processId in $managedPids) {
    if ($processId -eq $selectedPid) {
      continue
    }

    if ($Kind -eq "app") {
      & taskkill.exe /PID $processId /T /F 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0 -and (Test-Pid -ProcessId $processId)) {
        Stop-Process -Id $processId -Force
      }
    } else {
      Stop-Process -Id $processId -Force
    }
    Write-ServiceLog "Stopped duplicate $Name pid=$processId; canonical pid=$selectedPid"
  }

  Set-Content -LiteralPath $Path -Value $selectedPid -Encoding ascii
  return $selectedPid
}

function Get-PidAgeSeconds {
  param([Nullable[int]]$ProcessId)

  if ($null -eq $ProcessId) {
    return [double]::PositiveInfinity
  }

  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    return ((Get-Date) - $process.StartTime).TotalSeconds
  } catch {
    return [double]::PositiveInfinity
  }
}

function Test-LocalHealth {
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/live" -TimeoutSec 8
    return [bool]$health.ok
  } catch {
    Write-ServiceLog "Local health check failed: $($_.Exception.Message)"
    return $false
  }
}

function Test-PublicHealth {
  try {
    $health = Invoke-RestMethod -Uri "https://$PublicHost/api/live" -TimeoutSec 15
    return [bool]$health.ok
  } catch {
    Write-ServiceLog "Public health check failed: $($_.Exception.Message)"
    return $false
  }
}

function Stop-PidFile {
  param(
    [string]$Name,
    [string]$Path,
    [ValidateSet("app", "tunnel")]
    [string]$Kind
  )

  $processIds = @(@(
    @(Read-Pids -Path $Path) +
    @(Get-ManagedProcessIds -Kind $Kind)
  ) | Select-Object -Unique)
  $stoppedAny = $false

  foreach ($processId in $processIds | Select-Object -Unique) {
    if (Test-ManagedPid -ProcessId $processId -Kind $Kind) {
      if ($Kind -eq "app") {
        # Stop the full Node/Codex process tree. The runner journal converts any
        # interrupted in-flight work into a same-settings `resume` job on boot.
        # A short-lived grandchild may exit during enumeration. Windows
        # PowerShell can turn that stderr line into a terminating exception
        # before taskkill reaches Node. Check the actual processes instead.
        $workers = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $processId AND Name = 'codex.exe'" -ErrorAction Stop)
        & {
          $ErrorActionPreference = 'Continue'
          & taskkill.exe /PID $processId /T /F 2>&1 | Out-Null
        }
        if (Test-ManagedPid -ProcessId $processId -Kind "app") {
          Stop-Process -Id $processId -Force
        }
        foreach ($worker in $workers) {
          $remaining = Get-CimInstance Win32_Process -Filter "ProcessId = $($worker.ProcessId)" -ErrorAction Stop
          if ($remaining -and $remaining.CreationDate -eq $worker.CreationDate -and $remaining.ParentProcessId -eq $processId) {
            Stop-Process -Id $worker.ProcessId -Force
          }
        }
      } else {
        Stop-Process -Id $processId -Force
      }
      Write-Host "Stopped $Name (pid $processId)"
      Write-ServiceLog "Stopped $Name pid=$processId"
      $stoppedAny = $true
    } elseif (Test-Pid -ProcessId $processId) {
      Write-ServiceLog "$Name pid file pointed to a different process; removed stale pid=$processId without stopping it"
    } elseif ($null -ne $processId) {
      Write-ServiceLog "$Name was not running; removed stale pid=$processId"
    }
  }

  if (-not $stoppedAny) {
    Write-Host "$Name is not running"
    if ($processIds.Count -eq 0) {
      Write-ServiceLog "$Name was not running; no pid file"
    }
  }

  Remove-Item -LiteralPath $Path -ErrorAction SilentlyContinue
}

function Start-ManagedProcess {
  param(
    [string]$Name,
    [ValidateSet("app", "tunnel")]
    [string]$Kind,
    [string]$PidPath,
    [string]$FilePath,
    [string[]]$Arguments,
    [string]$Stdout,
    [string]$Stderr
  )

  $existingPid = Resolve-ManagedPid -Name $Name -Path $PidPath -Kind $Kind
  if (Test-ManagedPid -ProcessId $existingPid -Kind $Kind) {
    Write-Host "$Name is already running (pid $existingPid)"
    Write-ServiceLog "$Name already running pid=$existingPid"
    return
  }

  Write-ServiceLog "Starting $Name with $FilePath $($Arguments -join " ")"
  $process = Start-Process `
    -FilePath $FilePath `
    -ArgumentList $Arguments `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $Stdout `
    -RedirectStandardError $Stderr `
    -PassThru

  Set-Content -LiteralPath $PidPath -Value $process.Id -Encoding ascii
  Write-Host "Started $Name (pid $($process.Id))"
  Write-ServiceLog "Started $Name pid=$($process.Id)"
}

function Ensure-Build {
  if ((Test-Path -LiteralPath $ServerEntry) -and (Test-Path -LiteralPath $ClientEntry)) {
    return
  }

  Write-Host "Build output missing; running npm run build"
  Push-Location $ProjectRoot
  try {
    $npmCmd = Get-NpmCmd
    & $npmCmd run build
  } finally {
    Pop-Location
  }
}

function Test-WorkerRestartBlock {
  param([int]$AppProcessId)
  # Native workers are direct children. The durable journal also contains
  # delayed, queued, and interrupted work, none of which proves liveness.
  try {
    $workers = Get-CimInstance Win32_Process -Filter "ParentProcessId = $AppProcessId AND Name = 'codex.exe'" -ErrorAction Stop
    return [bool]$workers
  } catch {
    Write-ServiceLog "Worker discovery unavailable; preserving app until next check"
    return $true
  }
}

function Start-Remote {
  param([switch]$FromWatchdog)

  Ensure-Directories

  if ($FromWatchdog -and (Test-RemoteDisabled)) {
    Write-Host "Codex window remote is stopped; watchdog will not restart it until service:start is run."
    return
  }

  if (-not $FromWatchdog) {
    Enable-Remote
  }

  Ensure-Build
  Sync-ProjectControlToken

  $appPid = Resolve-ManagedPid -Name "Codex window remote app" -Path $AppPidFile -Kind "app"
  $tunnelPid = Resolve-ManagedPid -Name "Cloudflare tunnel" -Path $TunnelPidFile -Kind "tunnel"
  $appRunning = Test-ManagedPid -ProcessId $appPid -Kind "app"
  $tunnelRunning = Test-ManagedPid -ProcessId $tunnelPid -Kind "tunnel"

  # A limited watchdog may not see the pre-login server's command line.
  $unmanagedListener = $false
  $deferred = $false
  if (-not $appRunning) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners | Where-Object { $_.Port -eq 8787 }) {
      $unmanagedListener = $true
      $appRunning = Test-LocalHealth
      if (-not $appRunning) {
        Write-ServiceLog "Port 8787 occupied by unverified listener; refusing duplicate launch"
        $deferred = $true
      }
    }
  }

  if ($appRunning -and -not $unmanagedListener -and (Get-PidAgeSeconds -ProcessId $appPid) -gt 25) {
    $localHealthy = Test-LocalHealth
    if (-not $localHealthy) {
      Write-ServiceLog "App pid=$appPid failed first local health check; retrying before restart"
      Start-Sleep -Seconds 3
      $localHealthy = Test-LocalHealth
    }

    if (-not $localHealthy) {
      if (Test-WorkerRestartBlock -AppProcessId $appPid) {
        Write-ServiceLog "Deferring app restart to protect possible live workers"
        $deferred = $true
      } else {
        Write-Host "Codex window remote app is running but unhealthy; restarting it."
        Write-ServiceLog "App pid=$appPid failed confirmed local health check; restarting"
        Stop-PidFile -Name "Codex window remote app" -Path $AppPidFile -Kind "app"
        $appPid = $null
        $appRunning = $false
      }
    }
  }

  # A failed origin cannot diagnose the tunnel. Still start a missing tunnel.
  if ($deferred -and $tunnelRunning) { return }
  if (
    $tunnelRunning -and
    $appRunning -and
    (Get-PidAgeSeconds -ProcessId $tunnelPid) -gt 35 -and
    (Get-PidAgeSeconds -ProcessId $appPid) -gt 35
  ) {
    $publicHealthy = Test-PublicHealth
    if (-not $publicHealthy) {
      Write-ServiceLog "Tunnel pid=$tunnelPid failed first public health check; retrying before restart"
      Start-Sleep -Seconds 5
      $publicHealthy = Test-PublicHealth
    }

    if (-not $publicHealthy) {
      Write-Host "Cloudflare tunnel is running but public health failed; restarting it."
      Write-ServiceLog "Tunnel pid=$tunnelPid failed confirmed public health check; restarting"
      Stop-PidFile -Name "Cloudflare tunnel" -Path $TunnelPidFile -Kind "tunnel"
      $tunnelPid = $null
      $tunnelRunning = $false
    }
  }

  if ($appRunning -and $tunnelRunning) {
    Write-Host "Codex window remote app is already running (pid $appPid)"
    Write-Host "Cloudflare tunnel is already running (pid $tunnelPid)"
    Write-Host "Public URL: https://$PublicHost"
    return
  }

  $appLog = Join-Path $LogDir "app.stdout.log"
  $appErr = Join-Path $LogDir "app.stderr.log"
  $tunnelLog = Join-Path $LogDir "cloudflared.stdout.log"
  $tunnelErr = Join-Path $LogDir "cloudflared.stderr.log"
  $nodeExe = if ($appRunning) { "node.exe" } else { Get-NodeExe }
  $cloudflaredExe = if ($tunnelRunning) { "cloudflared.exe" } else { Get-CloudflaredExe }

  if (-not $appRunning -and -not $deferred) {
  Start-ManagedProcess `
    -Name "Codex window remote app" `
    -Kind "app" `
    -PidPath $AppPidFile `
    -FilePath $nodeExe `
    -Arguments @($ServerEntry) `
    -Stdout $appLog `
    -Stderr $appErr

  Start-Sleep -Seconds 2
  }

  Start-ManagedProcess `
    -Name "Cloudflare tunnel" `
    -Kind "tunnel" `
    -PidPath $TunnelPidFile `
    -FilePath $cloudflaredExe `
    -Arguments @("--config", $CloudflaredConfig, "tunnel", "run", $TunnelName) `
    -Stdout $tunnelLog `
    -Stderr $tunnelErr

  Write-Host "Public URL: https://$PublicHost"
}

function Turn-Off-ControlRoomLed {
  try {
    Sync-ProjectControlToken
    $headers = @{}
    if (-not [string]::IsNullOrWhiteSpace($env:CONTROL_TOKEN)) {
      $headers["x-control-token"] = $env:CONTROL_TOKEN
    }
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8787/api/control-room/led/off" -Headers $headers -TimeoutSec 4 | Out-Null
    Write-ServiceLog "Turned off Control Room macro-pad LED before stopping the app"
  } catch {
    Write-ServiceLog "Could not turn off Control Room macro-pad LED before app stop: $($_.Exception.Message)"
  }
}

function Stop-Remote {
  Ensure-Directories
  Turn-Off-ControlRoomLed
  Disable-Remote
  Stop-PidFile -Name "Cloudflare tunnel" -Path $TunnelPidFile -Kind "tunnel"
  Stop-PidFile -Name "Codex window remote app" -Path $AppPidFile -Kind "app"
}

function Show-Status {
  Ensure-Directories
  $appPid = Resolve-ManagedPid -Name "Codex window remote app" -Path $AppPidFile -Kind "app"
  $tunnelPid = Resolve-ManagedPid -Name "Cloudflare tunnel" -Path $TunnelPidFile -Kind "tunnel"
  $appRunning = Test-ManagedPid -ProcessId $appPid -Kind "app"
  $tunnelRunning = Test-ManagedPid -ProcessId $tunnelPid -Kind "tunnel"
  $watchdogInstalled = Test-WatchdogTaskInstalled
  $startupCmdExists = Test-Path -LiteralPath $StartupCmd
  $remoteDisabled = Test-RemoteDisabled

  Write-Host "App running: $appRunning $(if ($appPid) { "(pid $appPid)" })"
  Write-Host "Tunnel running: $tunnelRunning $(if ($tunnelPid) { "(pid $tunnelPid)" })"
  Write-Host "Auto-start disabled: $remoteDisabled"
  Write-Host "Watchdog task installed: $watchdogInstalled"
  Write-Host "Startup command installed: $startupCmdExists"
  Write-Host "Startup installed: $($watchdogInstalled -or $startupCmdExists)"
  Write-Host "Local URL: http://localhost:8787"
  Write-Host "Public URL: https://$PublicHost"

  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:8787/api/live" -TimeoutSec 15
    Write-Host "Health: $($health.ok)"
  } catch {
    Write-Host "Health: unavailable"
  }
}

function Install-StartupCommand {
  $command = "@echo off`r`nwscript.exe //B `"$WatchdogScript`"`r`n"
  Set-Content -LiteralPath $StartupCmd -Value $command -Encoding ascii
  Write-Host "Installed startup fallback: $StartupCmd"
  Write-ServiceLog "Installed startup fallback $StartupCmd"
}

function Install-StartupTask {
  # A GUI-subsystem launcher uses CREATE_NO_WINDOW for PowerShell; hiding an
  # already-created console can still briefly flash on the user's desktop.
  $launcherCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  $launcherOutput = Join-Path $RuntimeDir 'watchdog-launcher.exe'
  & $launcherCompiler /nologo /target:winexe ("/out:" + $launcherOutput) (Join-Path $PSScriptRoot 'WatchdogLauncher.cs')
  if ($LASTEXITCODE -ne 0) { throw 'Could not build the console-free watchdog launcher' }
  $action = New-ScheduledTaskAction `
    -Execute "wscript.exe" `
    -Argument "//B `"$WatchdogScript`"" `
    -WorkingDirectory $ProjectRoot
  $logonTrigger = New-ScheduledTaskTrigger -AtLogOn
  $startupTrigger = New-ScheduledTaskTrigger -AtStartup
  $watchdogTrigger = New-ScheduledTaskTrigger `
    -Once `
    -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes 1) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
  $principal = New-ScheduledTaskPrincipal `
    -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive `
    -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -WakeToRun `
    -Hidden `
    -MultipleInstances IgnoreNew `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

  try {
    Register-ScheduledTask `
      -TaskName $TaskName `
      -Action $action `
      -Trigger @($startupTrigger, $logonTrigger, $watchdogTrigger) `
      -Principal $principal `
      -Settings $settings `
      -Description "Keeps the Codex Window Remote app and Cloudflare tunnel running." `
      -Force | Out-Null

    Write-Host "Installed watchdog task: $TaskName"
    Write-ServiceLog "Installed watchdog scheduled task $TaskName"
    Update-WatchdogTaskSettings
    Install-StartupCommand
  } catch {
    Write-ServiceLog "Scheduled task install failed: $($_.Exception.Message)"
    $taskRun = "wscript.exe //B `"$WatchdogScript`""
    & schtasks.exe /Create /TN $TaskName /SC MINUTE /MO 1 /TR $taskRun /F | Out-Host
    if ($LASTEXITCODE -eq 0) {
      Write-Host "Installed watchdog task with schtasks.exe: $TaskName"
      Write-ServiceLog "Installed watchdog scheduled task with schtasks.exe $TaskName"
      Update-WatchdogTaskSettings
      Install-StartupCommand
      return
    }

    Write-ServiceLog "schtasks.exe install failed with exit code $LASTEXITCODE"
    Install-StartupCommand
    Write-Host "Scheduled task unavailable; the startup fallback will launch the watchdog at logon."
  }
}

function Uninstall-StartupTask {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  & schtasks.exe /Delete /TN $TaskName /F 2>$null | Out-Null
  Remove-Item -LiteralPath $StartupCmd -Force -ErrorAction SilentlyContinue
  Write-Host "Removed startup task/watchdog: $TaskName"
  Write-ServiceLog "Removed startup task/watchdog $TaskName"
}

function Invoke-WithServiceLock {
  param([scriptblock]$Body)

  $mutex = New-Object System.Threading.Mutex($false, $ServiceMutexName)
  $acquired = $false

  try {
    $acquired = $mutex.WaitOne([TimeSpan]::FromSeconds(55))
    if (-not $acquired) {
      Write-ServiceLog "Timed out waiting for service lock $ServiceMutexName"
      throw "Timed out waiting for another Codex window remote service action to finish."
    }

    & $Body
  } finally {
    if ($acquired) {
      $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
  }
}

Invoke-WithServiceLock {
  switch ($Command) {
    "install" {
      Install-StartupTask
    }
    "uninstall" {
      Uninstall-StartupTask
    }
    "start" {
      Start-Remote
    }
    "watchdog" {
      Start-Remote -FromWatchdog
    }
    "stop" {
      Stop-Remote
    }
    "restart" {
      Enable-Remote
      Stop-Remote
      Start-Remote
    }
    "status" {
      Show-Status
    }
  }
}
