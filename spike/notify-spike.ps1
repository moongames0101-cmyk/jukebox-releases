# Throwaway: can Gel see Windows notifications? Route 1: the pop-up windows through UI Automation.
# Route 2: Windows' own notification database.
$ErrorActionPreference = 'Continue'
$notes = New-Object System.Collections.Generic.List[string]
function N([string]$t) { $notes.Add($t); Write-Host $t }
$os = Get-CimInstance Win32_OperatingSystem
N ("OS: " + $os.Caption + " " + $os.Version)
$dbDir = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows\Notifications'
$db = Join-Path $dbDir 'wpndatabase.db'
N ("db exists: " + (Test-Path $db))
Get-ChildItem $dbDir -ErrorAction SilentlyContinue | ForEach-Object { N ("  " + $_.Name + " " + $_.Length) }
try { $fs = [IO.File]::Open($db, 'Open', 'Read', 'ReadWrite'); N ("db readable while Windows has it open: " + $fs.Length + " bytes"); $fs.Close() } catch { N ("db not readable: " + $_.Exception.Message) }

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
public static class Spy {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static List<string> Windows() {
    var list = new List<string>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (IsWindowVisible(h)) {
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        var t = new StringBuilder(256); GetWindowText(h, t, 256);
        uint pid; GetWindowThreadProcessId(h, out pid);
        string pn = "";
        try { pn = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
        list.Add(h.ToInt64() + "\t" + c + "\t" + t + "\t" + pn);
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static string Text(long h) {
    var sb = new StringBuilder();
    try {
      var el = AutomationElement.FromHandle(new IntPtr(h));
      foreach (AutomationElement e in el.FindAll(TreeScope.Subtree, Condition.TrueCondition)) {
        var n = e.Current.Name;
        if (!string.IsNullOrEmpty(n)) sb.Append(e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") + ":" + n + " | ");
      }
    } catch (Exception ex) { sb.Append("error " + ex.Message); }
    return sb.ToString();
  }
  public static List<string> Events = new List<string>();
  public static void Listen() {
    Automation.AddAutomationEventHandler(WindowPattern.WindowOpenedEvent, AutomationElement.RootElement, TreeScope.Subtree, delegate (object s, AutomationEventArgs e) {
      try {
        var el = (AutomationElement)s;
        var line = el.Current.ClassName + " / " + el.Current.Name + " / pid " + el.Current.ProcessId;
        try { line += " / text: " + Text(el.Current.NativeWindowHandle); } catch { }
        lock (Events) Events.Add(line);
      } catch (Exception ex) { lock (Events) Events.Add("err " + ex.Message); }
    });
  }
}
'@

$before = [Spy]::Windows()
[Spy]::Listen()
$marker = 'Hello from the island test ' + (Get-Random)
Set-Content -LiteralPath (Join-Path $env:RUNNER_TEMP 'marker.txt') -Value $marker -NoNewline
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml("<toast><visual><binding template=`"ToastGeneric`"><text>Gel test</text><text>$marker</text></binding></visual></toast>")
  $aumid = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
  N "toast sent"
} catch { N ("toast failed: " + $_.Exception.Message) }

$seen = @{}
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  foreach ($w in [Spy]::Windows()) {
    if (($before -notcontains $w) -and -not $seen.ContainsKey($w)) {
      $seen[$w] = 1
      $h = [long]($w.Split("`t")[0])
      N ("new window: " + ($w -replace "`t", ' | ') + " => " + [Spy]::Text($h))
    }
  }
}
N ("window-opened events: " + ((@([Spy]::Events)) -join ' || '))
foreach ($f in Get-ChildItem $dbDir -Filter 'wpndatabase*' -ErrorAction SilentlyContinue) {
  try {
    $fs = [IO.File]::Open($f.FullName, 'Open', 'Read', 'ReadWrite'); $buf = New-Object byte[] $fs.Length; [void]$fs.Read($buf, 0, $buf.Length); $fs.Close()
    N ($f.Name + ": the test text is in it: " + ([Text.Encoding]::UTF8.GetString($buf).Contains($marker)) + " (utf-16: " + ([Text.Encoding]::Unicode.GetString($buf).Contains($marker)) + ")")
  } catch { N ($f.Name + ": " + $_.Exception.Message) }
}
$msg = ($notes -join "`n").Replace('%', '%25').Replace("`r", '').Replace("`n", '%0A')
Write-Host "::notice title=Notification test (pop-ups and database)::$msg"
