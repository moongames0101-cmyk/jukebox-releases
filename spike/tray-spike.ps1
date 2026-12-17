$ErrorActionPreference = 'Continue'
$notes = New-Object System.Collections.Generic.List[string]
function N([string]$t) { $notes.Add($t); Write-Host $t }
$tmp = $env:RUNNER_TEMP
$log = Join-Path $tmp 'tray.log'
$exe = Join-Path $tmp 'TrayTest.exe'
Add-Type -Path (Join-Path $PSScriptRoot 'tray-app.cs') -OutputAssembly $exe -OutputType WindowsApplication -ReferencedAssemblies System.Windows.Forms, System.Drawing
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;
public static class Spy {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  public static List<string> Hook = new List<string>();
  class HookWindow : NativeWindow {
    uint msg;
    public HookWindow() { var cp = new CreateParams(); cp.ExStyle = 0x80; CreateHandle(cp); msg = RegisterWindowMessage("SHELLHOOK"); lock (Hook) Hook.Add("registered " + RegisterShellHookWindow(Handle)); }
    protected override void WndProc(ref Message m) {
      if ((uint)m.Msg == msg) { lock (Hook) Hook.Add(m.WParam.ToInt64() + ":" + m.LParam.ToInt64()); }
      base.WndProc(ref m);
    }
  }
  public static void StartHook() {
    var t = new Thread(() => { new HookWindow(); Application.Run(); });
    t.IsBackground = true; t.SetApartmentState(ApartmentState.STA); t.Start();
  }
  public static string Tree(IntPtr h, int max) {
    var sb = new StringBuilder();
    try {
      var el = AutomationElement.FromHandle(h);
      int n = 0;
      foreach (AutomationElement e in el.FindAll(TreeScope.Descendants, Condition.TrueCondition)) {
        var c = e.Current;
        if (c.ControlType != ControlType.Button && c.ControlType != ControlType.MenuItem) continue;
        sb.Append("[" + c.ControlType.ProgrammaticName.Replace("ControlType.", "") + " '" + c.Name + "' id=" + c.AutomationId + " cls=" + c.ClassName + " off=" + c.IsOffscreen + " r=" + c.BoundingRectangle + "] ");
        if (++n >= max) break;
      }
    } catch (Exception ex) { sb.Append("error " + ex.Message); }
    return sb.ToString();
  }
  public static string Invoke(IntPtr h, string name) {
    try {
      var el = AutomationElement.FromHandle(h);
      var b = el.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, name));
      if (b == null) {
        foreach (AutomationElement e in el.FindAll(TreeScope.Descendants, Condition.TrueCondition)) if (e.Current.Name.StartsWith(name)) { b = e; break; }
      }
      if (b == null) return "not found";
      object p;
      if (b.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { ((InvokePattern)p).Invoke(); return "invoked"; }
      return "no invoke pattern";
    } catch (Exception ex) { return "error " + ex.Message; }
  }
}
'@
[Spy]::StartHook()
$p = Start-Process -FilePath $exe -ArgumentList $log -PassThru
Start-Sleep -Seconds 3
$tray = [Spy]::FindWindow('Shell_TrayWnd', $null)
N ("tray window: " + $tray)
N ("visible taskbar buttons: " + [Spy]::Tree($tray, 40))
N ("invoke the test tray icon (taskbar showing): " + [Spy]::Invoke($tray, 'Gel tray test'))
Start-Sleep -Milliseconds 800
N ("log: " + ((Get-Content $log -ErrorAction SilentlyContinue) -join ' | '))
# Hidden, as Gel hides it
[void][Spy]::ShowWindow($tray, 0)
Start-Sleep -Milliseconds 500
N ("hidden taskbar buttons: " + [Spy]::Tree($tray, 40))
N ("invoke while hidden: " + [Spy]::Invoke($tray, 'Gel tray test'))
Start-Sleep -Milliseconds 800
N ("log: " + ((Get-Content $log -ErrorAction SilentlyContinue) -join ' | '))
N ("invoke 'Show Hidden Icons' while hidden: " + [Spy]::Invoke($tray, 'Show Hidden Icons'))
Start-Sleep -Milliseconds 800
$over = [Spy]::FindWindow('TopLevelWindowForOverflowXamlIsland', $null)
N ("overflow window: " + $over)
if ($over -ne [IntPtr]::Zero) { N ("overflow buttons: " + [Spy]::Tree($over, 40)); N ("invoke in overflow: " + [Spy]::Invoke($over, 'Gel tray test')) }
Start-Sleep -Seconds 4
N ("log: " + ((Get-Content $log -ErrorAction SilentlyContinue) -join ' | '))
N ("shell hook: " + ((@([Spy]::Hook) | Select-Object -Last 25) -join ' '))
[void][Spy]::ShowWindow($tray, 5)
Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
$msg = ($notes -join "`n").Replace('%', '%25').Replace("`r", '').Replace("`n", '%0A')
Write-Host "::notice title=Tray and attention test::$msg"
