# Checks the installer's clean-up (build/free-gel-files.ps1) the way Gel updates itself:
# Gel.exe starts the installer, the installer starts the old version's uninstaller, and both run
# the clean-up. The clean-up has to close that Gel too: if it doesn't, the old Gel keeps running
# from a temporary folder after the update and every newly opened Gel hands over to it.
# It must leave the uninstaller (and installer) that are running it alone.
#
# Pretend programs stand in for Gel and its uninstaller: each starts the next one and waits for it.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:TEMP 'gel-free-files-check'
Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
$inst = Join-Path $root 'Programs\gel'
New-Item -ItemType Directory -Force -Path (Join-Path $inst 'resources\app') | Out-Null
Set-Content -LiteralPath (Join-Path $inst 'resources\app\main.js') -Value '// a pretend Gel'

$src = @'
using System;
using System.Diagnostics;
using System.IO;
public static class Launcher {
  public static int Main() {
    string me = Process.GetCurrentProcess().MainModule.FileName;
    string[] next = File.ReadAllLines(Path.ChangeExtension(me, ".next"));
    ProcessStartInfo psi = new ProcessStartInfo(next[0], next.Length > 1 ? next[1] : "");
    psi.UseShellExecute = false;
    psi.CreateNoWindow = true;
    Process p = Process.Start(psi);
    p.WaitForExit();
    return p.ExitCode;
  }
}
'@
$launcher = Join-Path $root 'launcher.exe'
Add-Type -TypeDefinition $src -OutputAssembly $launcher -OutputType WindowsApplication
$gelExe = Join-Path $inst 'Gel.exe'
$uninstExe = Join-Path $inst 'Uninstall Gel.exe'
Copy-Item -LiteralPath $launcher -Destination $gelExe
Copy-Item -LiteralPath $launcher -Destination $uninstExe

$script = (Resolve-Path (Join-Path $PSScriptRoot '..\..\build\free-gel-files.ps1')).Path
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Set-Content -LiteralPath (Join-Path $inst 'Gel.next') -Value @($uninstExe, '')
Set-Content -LiteralPath (Join-Path $inst 'Uninstall Gel.next') -Value @($ps, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Path `"$inst`"")

$log = Join-Path $env:TEMP 'gel-update.log'
Remove-Item -LiteralPath $log -ErrorAction SilentlyContinue
$gel = Start-Process -FilePath $gelExe -PassThru
$null = $gel.Handle # keeps its exit code readable

# Wait for the clean-up to finish (it writes "Done." or "Nothing else is using Gel's files.")
$deadline = (Get-Date).AddSeconds(90)
$finished = $false
while ((Get-Date) -lt $deadline) {
  $lines = @(Get-Content -LiteralPath $log -ErrorAction SilentlyContinue)
  if ($lines | Where-Object { $_ -match "Done\.$|Nothing else is using Gel's files\.$" }) { $finished = $true; break }
  Start-Sleep -Milliseconds 500
}
$lines = @(Get-Content -LiteralPath $log -ErrorAction SilentlyContinue)
$lines | ForEach-Object { "log: $_" }
$gelExited = $gel.WaitForExit(15000)

$problems = @()
if (-not $finished) { $problems += "the clean-up didn't finish" }
if (-not ($lines -match "Closing Gel \($($gel.Id)\)")) { $problems += "the clean-up didn't close the Gel that started the update" }
if (-not $gelExited) { $problems += 'the Gel that started the update is still running' }
elseif ($gel.ExitCode -eq 0) { $problems += 'the Gel that started the update was left to finish on its own' }
if ($lines -match 'Closing Uninstall Gel') { $problems += 'the clean-up closed the uninstaller that was running it' }

# Tidy up whatever is left
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($inst, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($problems.Count) {
  $msg = ($problems -join '; ')
  Write-Output "::error title=Update closes the Gel that started it::$msg"
  exit 1
}
Write-Output "::notice title=Update closes the Gel that started it::The clean-up closed Gel ($($gel.Id), exit code $($gel.ExitCode)) and left its uninstaller alone."
exit 0
