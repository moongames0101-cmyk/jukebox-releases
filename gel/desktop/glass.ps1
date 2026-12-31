# The Windows side of Gel's glass dock, search, control centre and cards. Loaded by helper.ps1;
# every request here starts with "glass-". Each part gets ready the first time it's asked for.

function Initialize-GlassSound {
  if ($script:GlassSound) { return }
  Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'win\sound.cs') -Raw)
  $script:GlassSound = $true
}
function Initialize-GlassShell {
  if ($script:GlassShell) { return }
  Add-Type -ReferencedAssemblies 'System.Drawing' -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'win\shell.cs') -Raw)
  $script:GlassShell = $true
}
function Initialize-GlassBar {
  if ($script:GlassBar) { return }
  Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'win\bar.cs') -Raw)
  $script:GlassBar = $true
}
function Initialize-GlassKey {
  if ($script:GlassKey) { return }
  Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'win\key.cs') -Raw)
  $script:GlassKey = $true
}
function Initialize-GlassWinRt {
  if ($script:AsTaskOp) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $script:AsTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
}
function Initialize-GlassPods {
  if ($script:GlassPods) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $meta = Join-Path $env:WINDIR 'System32\WinMetadata'
  $net = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
  $refs = @('Windows.Foundation.winmd', 'Windows.Devices.winmd', 'Windows.Storage.winmd' | ForEach-Object { Join-Path $meta $_ })
  $refs += [System.WindowsRuntimeSystemExtensions].Assembly.Location
  $refs += @('System.Runtime.dll', 'System.Runtime.InteropServices.WindowsRuntime.dll' | ForEach-Object { Join-Path $net $_ } | Where-Object { Test-Path -LiteralPath $_ })
  # (not Add-Type: it tries to load the Windows metadata files as programs)
  $par = New-Object System.CodeDom.Compiler.CompilerParameters
  $par.GenerateInMemory = $true
  $par.ReferencedAssemblies.AddRange([string[]](@('System.dll', 'System.Core.dll') + $refs))
  $made = (New-Object Microsoft.CSharp.CSharpCodeProvider).CompileAssemblyFromSource($par, [string](Get-Content -LiteralPath (Join-Path $PSScriptRoot 'win\pods.cs') -Raw))
  if ($made.Errors.HasErrors) { throw (($made.Errors | Select-Object -First 4 | ForEach-Object { "$($_.Line): $($_.ErrorText)" }) -join ' / ') }
  $script:GlassPods = $true
}

function Get-GlassBluetooth {
  Initialize-GlassWinRt
  $null = [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
  $null = [Windows.Devices.Radios.RadioAccessStatus, Windows.System.Devices, ContentType = WindowsRuntime]
  $all = Wait-WinRt ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
  return @($all | Where-Object { [string]$_.Kind -eq 'Bluetooth' }) | Select-Object -First 1
}

# Everything in Start, by the id Windows opens it with
function Get-GlassApps([switch]$Fresh) {
  if ($Fresh -or -not $script:GlassApps) {
    $script:GlassApps = @(Get-StartApps | ForEach-Object { @{ name = [string]$_.Name; id = [string]$_.AppID } })
  }
  return ,$script:GlassApps
}

# Files by name, from Windows' own search index
function Find-GlassFiles([string]$text, [int]$most) {
  $words = @(($text -replace '[^\p{L}\p{N}\-. ]', ' ').Split(' ', [StringSplitOptions]::RemoveEmptyEntries) | Select-Object -First 6)
  if (-not $words.Count) { return ,@() }
  $like = ($words | ForEach-Object { "System.FileName LIKE '%$_%'" }) -join ' AND '
  $con = New-Object System.Data.OleDb.OleDbConnection "Provider=Search.CollatorDSO;Extended Properties='Application=Windows';"
  $out = New-Object System.Collections.ArrayList
  try {
    $con.Open()
    $cmd = $con.CreateCommand()
    $cmd.CommandTimeout = 4
    $cmd.CommandText = "SELECT TOP $most System.ItemPathDisplay, System.ItemTypeText, System.Size, System.DateModified FROM SystemIndex WHERE SCOPE='file:' AND $like AND System.ItemPathDisplay NOT LIKE '%\AppData\%' ORDER BY System.DateModified DESC"
    $r = $cmd.ExecuteReader()
    while ($r.Read()) {
      $size = $null
      if (-not $r.IsDBNull(2)) { $size = [double]$r.GetValue(2) }
      $when = $null
      if (-not $r.IsDBNull(3)) { $when = ([DateTime]$r.GetValue(3)).ToString('yyyy-MM-dd') }
      $null = $out.Add(@{ path = [string]$r.GetValue(0); type = [string]$r.GetValue(1); size = $size; when = $when })
    }
    $r.Close()
  } finally { $con.Close() }
  return ,$out.ToArray()
}

# The black pointer that comes with Windows (its own "Windows Black" set). What was there before is
# kept in a file, so it goes back exactly as it was.
function Set-GlassPointer([bool]$on) {
  $key = 'HKCU:\Control Panel\Cursors'
  $file = Join-Path $DataDir 'pointer-before.json'
  $black = [ordered]@{ Arrow = 'arrow_r.cur'; Help = 'help_r.cur'; AppStarting = 'wait_r.cur'; Wait = 'busy_r.cur'; Crosshair = 'cross_r.cur'; IBeam = 'beam_r.cur'; NWPen = 'pen_r.cur'; No = 'no_r.cur'; SizeNS = 'size4_r.cur'; SizeWE = 'size3_r.cur'; SizeNWSE = 'size2_r.cur'; SizeNESW = 'size1_r.cur'; SizeAll = 'move_r.cur'; UpArrow = 'up_r.cur' }
  $item = Get-Item -LiteralPath $key
  if ($on) {
    if (-not (Test-Path -LiteralPath $file)) {
      $was = @{}
      foreach ($n in $black.Keys) { $was[$n] = $item.GetValue($n, $null, 'DoNotExpandEnvironmentNames') }
      ConvertTo-Json $was | Set-Content -LiteralPath $file -Encoding UTF8
    }
    $set = 0
    foreach ($n in $black.Keys) {
      if (Test-Path -LiteralPath (Join-Path $env:WINDIR "cursors\$($black[$n])")) { Set-ItemProperty -LiteralPath $key -Name $n -Value "%SystemRoot%\cursors\$($black[$n])" -Type ExpandString; $set++ }
    }
    if (-not $set) { Remove-Item -LiteralPath $file; return 0 }
  } else {
    if (-not (Test-Path -LiteralPath $file)) { return 0 }
    $was = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    $set = 0
    foreach ($n in $black.Keys) {
      $v = $was.$n
      if ($null -eq $v) { Remove-ItemProperty -LiteralPath $key -Name $n -ErrorAction SilentlyContinue } else { Set-ItemProperty -LiteralPath $key -Name $n -Value ([string]$v) -Type ExpandString }
      $set++
    }
  }
  Initialize-GlassShell
  if (-not [GelGlass.Shell]::Pointers()) { throw 'Windows did not take the new pointer.' }
  if (-not $on) { Remove-Item -LiteralPath $file }
  return $set
}

function Invoke-Glass([string]$cmd, $a) {
  switch ($cmd) {
    'glass-sound' {
      Initialize-GlassSound
      return @{ outputs = [GelGlass.Sound]::Outputs(); apps = [GelGlass.Sound]::Apps() }
    }
    'glass-output' { Initialize-GlassSound; return [GelGlass.Sound]::Use([string]$a.id) }
    'glass-app-volume' {
      Initialize-GlassSound
      $level = -1.0
      if ($null -ne $a.level) { $level = [double]$a.level; if ($level -lt 0 -or $level -gt 1) { throw 'The volume goes from 0 to 1.' } }
      $mute = -1
      if ($null -ne $a.mute) { $mute = [int][bool]$a.mute }
      return [GelGlass.Sound]::SetApp([string]$a.exe, [float]$level, $mute)
    }
    'glass-icon' {
      Initialize-GlassShell
      $size = [Math]::Max(16, [Math]::Min(256, [int]$a.size))
      return [GelGlass.Shell]::Icon([string]$a.what, $size)
    }
    'glass-bin' { Initialize-GlassShell; return [GelGlass.Shell]::Bin() }
    'glass-bin-open' { Start-Process -FilePath 'explorer.exe' -ArgumentList 'shell:RecycleBinFolder'; return $true }
    'glass-brightness' {
      $want = -1
      if ($null -ne $a.level) { $want = [Math]::Max(0, [Math]::Min(100, [int]$a.level)) }
      # A laptop's own screen first
      try {
        $now = Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
        if ($now) {
          if ($want -ge 0) {
            Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1 |
              Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]0; Brightness = [byte]$want } | Out-Null
            return $want
          }
          return [int]$now.CurrentBrightness
        }
      } catch { }
      Initialize-GlassShell
      return [GelGlass.Screens]::Brightness($want)
    }
    'glass-bluetooth' {
      $radio = Get-GlassBluetooth
      if (-not $radio) { return @{ there = $false; on = $false } }
      if ($null -ne $a.on) {
        $null = Wait-WinRt ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])
        $want = if ([bool]$a.on) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
        $null = Wait-WinRt ($radio.SetStateAsync($want)) ([Windows.Devices.Radios.RadioAccessStatus]) 8000
      }
      return @{ there = $true; on = ([string]$radio.State -eq 'On') }
    }
    'glass-pods' {
      Initialize-GlassPods
      if ($a.start -eq $true) { return [GelGlass.Pods]::Start() }
      if ($a.stop -eq $true) { [GelGlass.Pods]::Stop(); return '' }
      return [GelGlass.Pods]::Last()
    }
    'glass-power' {
      # Never forced: an app with something unsaved can still say so and stop it
      switch ([string]$a.action) {
        'lock' { Start-Process -FilePath 'rundll32.exe' -ArgumentList 'user32.dll,LockWorkStation' }
        'sleep' { Add-Type -AssemblyName System.Windows.Forms; $null = [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) }
        'restart' { Start-Process -FilePath 'shutdown.exe' -ArgumentList '/r /t 0' -WindowStyle Hidden }
        'shutdown' { Start-Process -FilePath 'shutdown.exe' -ArgumentList '/s /t 0' -WindowStyle Hidden }
        'signout' { Start-Process -FilePath 'shutdown.exe' -ArgumentList '/l' -WindowStyle Hidden }
        default { throw "Unknown power action $($a.action)" }
      }
      return $true
    }
    'glass-pointer' { return (Set-GlassPointer ([bool]$a.on)) }
    'glass-tasks' { Start-Process -FilePath 'taskmgr.exe'; return $true }
    'glass-apps' { return ,(Get-GlassApps -Fresh) }
    'glass-launch' {
      # Only something Windows itself lists in Start
      $id = [string]$a.id
      if (-not $id -or -not ((Get-GlassApps) | Where-Object { $_.id -eq $id } | Select-Object -First 1)) { throw "Windows doesn't list that app." }
      Start-Process ('shell:AppsFolder\' + $id)
      return $true
    }
    'glass-files' { return ,(Find-GlassFiles ([string]$a.text) ([Math]::Max(1, [Math]::Min(20, [int]$a.most)))) }
    default { throw "Unknown request $cmd" }
  }
}
