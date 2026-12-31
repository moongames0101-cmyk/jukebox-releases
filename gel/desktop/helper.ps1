# Gel's desktop helper for Windows.
#
# Gel starts this hidden and talks to it one line at a time: each request is one line of JSON
# ({"id":1,"cmd":"...","args":{...}}) and each answer is one line of JSON ({"id":1,"ok":true,"result":...}).
#
# It only touches your own settings (HKEY_CURRENT_USER), your wallpaper and Gel's own windows.
# The registry keys and values it may read or change are listed in $Allowed below; anything else is refused.
param([string]$DataDir = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

// A program started by Gel gets a copy of every handle Gel has marked to be passed on, and while
// Gel starts one of its own processes (graphics, a window's page) that includes that process's line
// to Gel. Kept open here, Gel would never notice that process ending: its windows would stand still
// for good, clicks and all. So the first thing this helper does is let go of any that aren't its own.
public static class GelPipes {
  [DllImport("kernel32.dll")] static extern bool GetHandleInformation(IntPtr h, out uint flags);
  [DllImport("kernel32.dll")] static extern uint GetFileType(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static int LetGo() {
    IntPtr a = GetStdHandle(-10), b = GetStdHandle(-11), c = GetStdHandle(-12);
    int n = 0;
    for (int v = 4; v < 0x8000; v += 4) {
      IntPtr h = new IntPtr(v);
      uint flags;
      // Passed on by Gel (1: can be inherited), a pipe (3), and not this helper's own input or output
      if (h == a || h == b || h == c || !GetHandleInformation(h, out flags) || (flags & 1) == 0 || GetFileType(h) != 3) continue;
      if (CloseHandle(h)) n++;
    }
    return n;
  }
}

public static class GelDesk {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SystemParametersInfo(uint action, uint param, string value, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", SetLastError = true)] static extern IntPtr SendMessageTimeoutNum(IntPtr hwnd, uint msg, UIntPtr wParam, IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd, ref POINT p);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr64(IntPtr hwnd, int index);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr64(IntPtr hwnd, int index, IntPtr value);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong32(IntPtr hwnd, int index);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] static extern int SetWindowLong32(IntPtr hwnd, int index, int value);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint key, byte alpha, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr mon, ref MONITORINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr h, StringBuilder s, int n);

  const uint SPI_SETDESKWALLPAPER = 0x14;
  const uint SPIF_UPDATEINIFILE = 1, SPIF_SENDCHANGE = 2;
  const uint WM_SETTINGCHANGE = 0x1A;
  const uint SMTO_NORMAL = 0, SMTO_ABORTIFHUNG = 2;
  const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
  const long WS_CHILD = 0x40000000L, WS_POPUP = 0x80000000L;
  const long WS_EX_LAYERED = 0x80000L, WS_EX_NOREDIRECTIONBITMAP = 0x200000L;
  const uint SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOZORDER = 4, SWP_NOACTIVATE = 0x10;

  static long GetLong(IntPtr h, int i) { return IntPtr.Size == 8 ? GetWindowLongPtr64(h, i).ToInt64() : GetWindowLong32(h, i); }
  static void SetLong(IntPtr h, int i, long v) { if (IntPtr.Size == 8) SetWindowLongPtr64(h, i, new IntPtr(v)); else SetWindowLong32(h, i, unchecked((int)v)); }
  static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(128); GetClassName(h, sb, 128); return sb.ToString(); }

  public static bool SetWallpaper(string path) {
    return SystemParametersInfo(SPI_SETDESKWALLPAPER, 0, path, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE);
  }

  // Repaints the desktop with the wallpaper Windows already has (clears the last frame of an animated one).
  public static void RefreshWallpaper() {
    SystemParametersInfo(SPI_SETDESKWALLPAPER, 0, null, SPIF_UPDATEINIFILE);
  }

  // Tells open windows and the taskbar that a setting changed, e.g. "ImmersiveColorSet" or "TraySettings".
  public static bool Broadcast(string area) {
    UIntPtr r;
    return SendMessageTimeout(new IntPtr(0xffff), WM_SETTINGCHANGE, UIntPtr.Zero, area, SMTO_ABORTIFHUNG, 3000, out r) != IntPtr.Zero;
  }

  static IntPtr progman = IntPtr.Zero;
  static bool raised = false;

  // Finds the layer that sits behind the desktop icons. Windows 11 24H2 and newer keep it
  // inside the "Program Manager" window ("raised desktop"); older versions keep it next to it.
  static IntPtr FindWallpaperLayer() {
    progman = FindWindow("Progman", null);
    if (progman == IntPtr.Zero) return IntPtr.Zero;
    raised = (GetLong(progman, GWL_EXSTYLE) & WS_EX_NOREDIRECTIONBITMAP) != 0;
    UIntPtr r;
    SendMessageTimeoutNum(progman, 0x052C, new UIntPtr(0xD), new IntPtr(1), SMTO_NORMAL, 1000, out r);
    IntPtr worker = IntPtr.Zero;
    if (raised) {
      worker = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
    } else {
      IntPtr found = IntPtr.Zero;
      EnumWindows(delegate (IntPtr top, IntPtr p) {
        if (FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) {
          IntPtr w = FindWindowEx(IntPtr.Zero, top, "WorkerW", null);
          if (w != IntPtr.Zero) found = w;
        }
        return true;
      }, IntPtr.Zero);
      worker = found;
      if (worker == IntPtr.Zero) worker = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
    }
    return worker;
  }

  public static string DesktopMode() {
    IntPtr worker = FindWallpaperLayer();
    if (progman == IntPtr.Zero) return "none";
    if (worker == IntPtr.Zero) return raised ? "raised-noworker" : "noworker";
    return raised ? "raised" : "classic";
  }

  // Puts one of Gel's windows behind the desktop icons, covering the screen area x, y, w, h
  // (in real screen pixels). Returns how it was done.
  // how: "" picks for itself; "progman" hangs it inside Program Manager on the newer desktop.
  public static string Attach(long handle, int x, int y, int w, int h, string how) {
    IntPtr hwnd = new IntPtr(handle);
    if (!IsWindow(hwnd)) throw new Exception("the wallpaper window closed before Gel could place it");
    IntPtr worker = FindWallpaperLayer();
    if (progman == IntPtr.Zero) throw new Exception("Windows' desktop isn't running (Explorer may be restarting)");
    if (how == "progman" && raised) worker = IntPtr.Zero;
    IntPtr parent;
    string mode;
    if (worker != IntPtr.Zero) {
      if (SetParent(hwnd, worker) == IntPtr.Zero) throw new Exception("Windows wouldn't put the wallpaper behind your icons (error " + Marshal.GetLastWin32Error() + ")");
      parent = worker;
      mode = raised ? "raised" : "classic";
    } else if (raised) {
      // No WorkerW yet: hang it inside Program Manager, just under the icons.
      IntPtr defView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
      SetLong(hwnd, GWL_STYLE, (GetLong(hwnd, GWL_STYLE) | WS_CHILD) & ~WS_POPUP);
      SetLong(hwnd, GWL_EXSTYLE, GetLong(hwnd, GWL_EXSTYLE) | WS_EX_LAYERED);
      SetLayeredWindowAttributes(hwnd, 0, 255, 2);
      if (SetParent(hwnd, progman) == IntPtr.Zero) throw new Exception("Windows wouldn't put the wallpaper behind your icons (error " + Marshal.GetLastWin32Error() + ")");
      if (defView != IntPtr.Zero) SetWindowPos(hwnd, defView, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      parent = progman;
      mode = "raised-progman";
    } else {
      throw new Exception("Gel couldn't find the layer behind your desktop icons");
    }
    POINT pt; pt.X = x; pt.Y = y;
    ScreenToClient(parent, ref pt);
    SetWindowPos(hwnd, IntPtr.Zero, pt.X, pt.Y, w, h, SWP_NOACTIVATE | SWP_NOZORDER);
    return mode;
  }

  public static bool IsAttached(long handle) {
    IntPtr hwnd = new IntPtr(handle);
    if (!IsWindow(hwnd)) return false;
    string cls = ClassOf(GetAncestor(hwnd, 1));
    return cls == "WorkerW" || cls == "Progman";
  }

  // "full|rect|whole|screen|zoomed": whether a game or video is full screen, the screen a maximised
  // window covers, and whether the window in front is maximised (never full screen, even with no taskbar).
  public static string Covered() {
    int st = 0;
    try { SHQueryUserNotificationState(out st); } catch (Exception) { st = 0; }
    bool full = st == 2 || st == 3 || st == 4;
    string rect = "";
    string whole = "0";
    string screen = "";
    IntPtr fg = GetForegroundWindow();
    if (fg != IntPtr.Zero && IsWindowVisible(fg)) {
      string cls = ClassOf(fg);
      if (cls != "Progman" && cls != "WorkerW" && cls != "Shell_TrayWnd" && cls != "Shell_SecondaryTrayWnd") {
        IntPtr mon = MonitorFromWindow(fg, 2);
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        RECT wr;
        if (GetMonitorInfo(mon, ref mi) && GetWindowRect(fg, out wr)) {
          bool fills = wr.Left <= mi.rcMonitor.Left && wr.Top <= mi.rcMonitor.Top && wr.Right >= mi.rcMonitor.Right && wr.Bottom >= mi.rcMonitor.Bottom;
          bool covers = IsZoomed(fg) || fills;
          screen = mi.rcMonitor.Left + "," + mi.rcMonitor.Top + "," + mi.rcMonitor.Right + "," + mi.rcMonitor.Bottom;
          if (covers) rect = screen;
          if (fills) whole = "1";
        }
      }
    }
    return (full ? "1" : "0") + "|" + rect + "|" + whole + "|" + screen + "|" + (fg != IntPtr.Zero && IsZoomed(fg) ? "1" : "0") + "|" + CoveredScreens();
  }

  // Every screen a window covers, whether it's in front or not ("l,t,r,b;l,t,r,b"): the wallpaper
  // on that screen can't be seen. Not counted: minimised windows, windows on another desktop
  // (cloaked), see-through ones like Gel's island (layered), tool windows, the desktop itself.
  // Overlays that fill a screen but can be seen through (recorders, desktop widgets) say so by
  // being click-through, never taking focus or drawing without a background; a maximised window
  // is an app even if it draws that way.
  const long WS_EX_TOOLWINDOW = 0x80L, WS_EX_TRANSPARENT = 0x20L, WS_EX_NOACTIVATE = 0x08000000L;
  // Several windows can cover a screen between them (two side by side, say), so each marks what it
  // hides on a coarse grid laid over its screen.
  const int GW = 32, GH = 18;
  static bool[] Grid(System.Collections.Generic.Dictionary<string, bool[]> all, string screen) {
    bool[] g; if (!all.TryGetValue(screen, out g)) { g = new bool[GW * GH]; all[screen] = g; }
    return g;
  }
  static string CoveredScreens() {
    var found = new System.Collections.Generic.List<string>();
    var grids = new System.Collections.Generic.Dictionary<string, bool[]>();
    try {
      EnumWindows(delegate (IntPtr h, IntPtr p) {
        try {
          if (!IsWindowVisible(h) || IsIconic(h)) return true;
          long ex = GetLong(h, GWL_EXSTYLE);
          if ((ex & WS_EX_LAYERED) != 0 || (ex & WS_EX_TOOLWINDOW) != 0) return true;
          if (!IsZoomed(h) && (ex & (WS_EX_NOREDIRECTIONBITMAP | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) != 0) return true;
          int cloaked = 0;
          if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
          string cls = ClassOf(h);
          if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
          StringBuilder t = new StringBuilder(64);
          InternalGetWindowText(h, t, 64);
          if (t.ToString() == "Gel animated wallpaper") return true;
          RECT wr;
          if (!GetWindowRect(h, out wr)) return true;
          MONITORINFO mi = new MONITORINFO();
          mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
          if (!GetMonitorInfo(MonitorFromWindow(h, 2), ref mi)) return true;
          RECT m = mi.rcMonitor;
          int w = Math.Min(wr.Right, m.Right) - Math.Max(wr.Left, m.Left);
          int hh = Math.Min(wr.Bottom, m.Bottom) - Math.Max(wr.Top, m.Top);
          int mw = m.Right - m.Left, mh = m.Bottom - m.Top;
          // Most of the screen; a maximised window leaves room for a taskbar
          int need = IsZoomed(h) ? 75 : 90;
          string s = m.Left + "," + m.Top + "," + m.Right + "," + m.Bottom;
          if (w * 100 >= mw * need && hh * 100 >= mh * need) {
            if (!found.Contains(s)) found.Add(s);
          } else if (w > 0 && hh > 0) {
            bool[] g = Grid(grids, s);
            for (int j = 0; j < GH; j++) for (int i = 0; i < GW; i++) {
              int x = m.Left + (2 * i + 1) * mw / (2 * GW), y = m.Top + (2 * j + 1) * mh / (2 * GH);
              if (x >= wr.Left && x < wr.Right && y >= wr.Top && y < wr.Bottom) g[j * GW + i] = true;
            }
          }
        } catch (Exception) { }
        return true;
      }, IntPtr.Zero);
      foreach (var one in grids) {
        int n = 0; foreach (bool b in one.Value) if (b) n++;
        if (n * 100 >= GW * GH * 90 && !found.Contains(one.Key)) found.Add(one.Key);
      }
    } catch (Exception) { }
    return string.Join(";", found.ToArray());
  }
}
'@
$letGo = 0
if (-not $env:GEL_KEEP_PIPES) { try { $letGo = [GelPipes]::LetGo() } catch { $letGo = 0 } }

# Registry values Gel may read and change, all under HKEY_CURRENT_USER.
$Allowed = @{
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' = @('AppsUseLightTheme', 'SystemUsesLightTheme', 'ColorPrevalence', 'EnableTransparency')
  'HKCU:\Software\Microsoft\Windows\DWM' = @('AccentColor', 'ColorizationColor', 'ColorizationAfterglow', 'ColorPrevalence')
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Accent' = @('AccentPalette', 'AccentColorMenu', 'StartColorMenu')
  'HKCU:\Control Panel\Desktop' = @('WallPaper', 'WallpaperStyle', 'TileWallpaper', 'AutoColorization')
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' = @('TaskbarAl')
}

function Assert-Allowed([string]$path, [string]$name) {
  if (-not $Allowed.ContainsKey($path)) { throw "Gel doesn't change $path" }
  if ($Allowed[$path] -notcontains $name) { throw "Gel doesn't change $name" }
}

function Get-RegValues($items) {
  $out = New-Object System.Collections.ArrayList
  foreach ($it in @($items)) {
    Assert-Allowed $it.path $it.name
    $kind = $null
    $value = $null
    $key = Get-Item -LiteralPath $it.path -ErrorAction SilentlyContinue
    if ($key) {
      $v = $key.GetValue($it.name, $null, 'DoNotExpandEnvironmentNames')
      if ($null -ne $v) {
        $kind = $key.GetValueKind($it.name).ToString()
        if ($v -is [byte[]]) { $value = [Convert]::ToBase64String($v) } else { $value = $v }
      }
    }
    $null = $out.Add(@{ path = $it.path; name = $it.name; kind = $kind; value = $value })
  }
  return ,$out.ToArray()
}

function Set-RegValues($items) {
  foreach ($it in @($items)) {
    Assert-Allowed $it.path $it.name
    if ($null -eq $it.kind) {
      Remove-ItemProperty -LiteralPath $it.path -Name $it.name -ErrorAction SilentlyContinue
      continue
    }
    if (-not (Test-Path -LiteralPath $it.path)) { $null = New-Item -Path $it.path -Force }
    switch ([string]$it.kind) {
      'DWord' { $v = [int]$it.value }
      'Binary' { $v = [Convert]::FromBase64String([string]$it.value) }
      'String' { $v = [string]$it.value }
      'ExpandString' { $v = [string]$it.value }
      default { throw "Gel can't write $($it.kind) values" }
    }
    $null = New-ItemProperty -LiteralPath $it.path -Name $it.name -PropertyType ([string]$it.kind) -Value $v -Force
  }
  return $true
}

function Get-TranslucentTB {
  $r = @{ installed = $false; running = $false; store = $false; family = $null; appId = $null; exe = $null; version = $null }
  $pkg = $null
  try { $pkg = Get-AppxPackage -Name '*TranslucentTB*' -ErrorAction SilentlyContinue | Select-Object -First 1 } catch { $pkg = $null }
  if ($pkg) {
    $r.installed = $true
    $r.store = $true
    $r.family = [string]$pkg.PackageFamilyName
    $r.version = [string]$pkg.Version
    try {
      $m = Get-AppxPackageManifest $pkg
      $r.appId = [string](@($m.Package.Applications.Application)[0].Id)
    } catch { $r.appId = 'App' }
  }
  $proc = Get-Process -Name 'TranslucentTB' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($proc) {
    $r.running = $true
    try { $r.exe = [string]$proc.Path } catch { $r.exe = $null }
    if (-not $r.store -and $r.exe) { $r.installed = $true }
  }
  return $r
}

# ---------- What's playing (Windows' media controls, the same ones the volume pop-up shows) ----------
$script:Media = $null
$script:AsTaskOp = $null

function Wait-WinRt($op, [Type]$type, [int]$ms = 5000) {
  $task = $script:AsTaskOp.MakeGenericMethod($type).Invoke($null, @($op))
  try {
    if (-not $task.Wait($ms)) { throw "Windows took too long to say what's playing." }
  } catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    throw $e.Message
  }
  return $task.Result
}

function Initialize-Media {
  if ($script:Media) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $script:AsTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $script:Media = Wait-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}

# WinRT objects in PowerShell can be closed one way or the other, depending on the object
function Close-WinRt($o) {
  if ($null -eq $o) { return }
  try { $o.Dispose() } catch { try { $o.Close() } catch { } }
}

# PowerShell sees the cover as a bare COM object, so its methods are called through the
# WinRT interface types (reflection asks Windows for the right interface each time).
function Read-Cover($props) {
  if (-not $props.Thumbnail) { throw 'no cover' }
  $stream = Wait-WinRt ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  try {
    $mime = $null
    try { $mime = [string][Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType').GetValue($stream) } catch { }
    if ($mime -notmatch '^image/(png|jpeg|jpg|gif|webp|bmp)$') { $mime = 'image/jpeg' }
    $bytes = $null
    $why = @()
    # First way: as an ordinary .NET stream
    try {
      $asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
      $net = $asStream.Invoke($null, @($stream))
      $copy = New-Object System.IO.MemoryStream
      $net.CopyTo($copy)
      $bytes = $copy.ToArray()
    } catch { $why += "stream: $($_.Exception.Message)" }
    # Second way: read it in pieces through Windows' own reader
    if (-not $bytes -or $bytes.Length -eq 0) {
      try {
        $input = [Windows.Storage.Streams.IRandomAccessStream].GetMethod('GetInputStreamAt').Invoke($stream, @([uint64]0))
        $reader = [Windows.Storage.Streams.DataReader].GetConstructor([Type[]]@([Windows.Storage.Streams.IInputStream])).Invoke(@($input))
        $reader.InputStreamOptions = 'Partial'
        $all = New-Object System.IO.MemoryStream
        try {
          while ($all.Length -le 3MB) {
            $n = Wait-WinRt ($reader.LoadAsync(65536)) ([uint32])
            if ($n -eq 0) { break }
            $chunk = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::ToArray($reader.ReadBuffer($n))
            $all.Write($chunk, 0, $chunk.Length)
          }
        } finally { Close-WinRt $reader }
        $bytes = $all.ToArray()
      } catch { $why += "pieces: $($_.Exception.Message)" }
    }
    if (-not $bytes -or $bytes.Length -eq 0) { throw ("the cover was empty. " + ($why -join '; ')) }
    if ($bytes.Length -gt 3MB) { throw 'the cover is too big' }
    return @{ mime = $mime; data = [Convert]::ToBase64String($bytes) }
  } finally { Close-WinRt $stream }
}

# The song (or video) Windows says is playing. The cover only comes back when the song changed
# since `known`, so asking every couple of seconds stays cheap.
# The music Gel shows and controls: whatever is playing, otherwise what Windows calls current
function Get-MediaSession {
  Initialize-Media
  foreach ($s in @($script:Media.GetSessions())) {
    if ([string]$s.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $s }
  }
  return $script:Media.GetCurrentSession()
}

function Get-NowPlaying([string]$known) {
  $session = Get-MediaSession
  if (-not $session) { return @{ state = 'none' } }
  # The app can close while Gel is asking; that just means nothing is playing
  try {
    $props = Wait-WinRt ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if (-not $props -or -not $props.Title) { return @{ state = 'none' } }
    $info = $session.GetPlaybackInfo()
    $status = ([string]$info.PlaybackStatus).ToLowerInvariant()
    $ctl = $info.Controls
    $can = @{ toggle = [bool]$ctl.IsPlayPauseToggleEnabled; next = [bool]$ctl.IsNextEnabled; previous = [bool]$ctl.IsPreviousEnabled; seek = [bool]$ctl.IsPlaybackPositionEnabled }
    $tl = $session.GetTimelineProperties()
  } catch { return @{ state = 'none' } }
  $app = [string]$session.SourceAppUserModelId
  $key = [string]::Join([string][char]31, @([string]$props.Title, [string]$props.Artist, [string]$props.AlbumTitle, $app))
  $r = @{
    state = $status
    app = $app
    title = [string]$props.Title
    artist = [string]$props.Artist
    album = [string]$props.AlbumTitle
    position = [double]$tl.Position.TotalSeconds
    duration = [double]($tl.EndTime - $tl.StartTime).TotalSeconds
    updated = [double]$tl.LastUpdatedTime.ToUnixTimeMilliseconds()
    key = $key
    can = $can
    cover = $null
  }
  if ($key -ne $known) {
    try { $r.cover = Read-Cover $props } catch { $r.cover = $null; $r.coverError = [string]$_.Exception.Message }
  }
  return $r
}

# The island's music buttons, on the same music Gel shows
function Invoke-MediaControl([string]$action, $position) {
  if (@('toggle', 'next', 'previous', 'seek') -notcontains $action) { throw "Unknown music action $action" }
  $session = Get-MediaSession
  if (-not $session) { return @{ ok = $false } }
  try {
    switch ($action) {
      'toggle' { $op = $session.TryTogglePlayPauseAsync() }
      'next' { $op = $session.TrySkipNextAsync() }
      'previous' { $op = $session.TrySkipPreviousAsync() }
      'seek' {
        $sec = [double]$position
        if ($sec -lt 0 -or [double]::IsNaN($sec)) { throw 'That place in the song is outside it.' }
        $op = $session.TryChangePlaybackPositionAsync([long]($sec * 10000000))
      }
    }
    return @{ ok = [bool](Wait-WinRt $op ([bool])) }
  } catch {
    if ($_.Exception.Message -like 'That place*') { throw }
    return @{ ok = $false }
  }
}

# Windows' main volume, through Core Audio. A PC with no speakers or headphones has none.
function Initialize-Audio {
  if ($script:AudioReady) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGelEndpointVolume {
  int RegisterControlChangeNotify(IntPtr p); int UnregisterControlChangeNotify(IntPtr p);
  int GetChannelCount(out int n);
  int SetMasterVolumeLevel(float db, ref Guid ctx); int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
  int GetMasterVolumeLevel(out float db); int GetMasterVolumeLevelScalar(out float level);
  int SetChannelVolumeLevel(uint ch, float db, ref Guid ctx); int SetChannelVolumeLevelScalar(uint ch, float level, ref Guid ctx);
  int GetChannelVolumeLevel(uint ch, out float db); int GetChannelVolumeLevelScalar(uint ch, out float level);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGelMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object iface); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IGelMMDeviceEnumerator { int NotImpl1(); int GetDefaultAudioEndpoint(int flow, int role, out IGelMMDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class GelMMDeviceEnumerator { }
public static class GelAudio {
  static IGelEndpointVolume Endpoint() {
    var en = (IGelMMDeviceEnumerator)(new GelMMDeviceEnumerator());
    IGelMMDevice dev = null;
    try {
      if (en.GetDefaultAudioEndpoint(0, 1, out dev) != 0 || dev == null) return null;
      Guid iid = typeof(IGelEndpointVolume).GUID;
      object o;
      if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) return null;
      return (IGelEndpointVolume)o;
    } finally {
      try { if (dev != null) Marshal.ReleaseComObject(dev); Marshal.ReleaseComObject(en); } catch (Exception) { }
    }
  }
  static string Fmt(float level, bool muted) { return level.ToString(System.Globalization.CultureInfo.InvariantCulture) + "|" + (muted ? "1" : "0"); }
  // Watching the volume for the island's pop-up: a look 5 times a second inside this helper
  // (the sound device is found again every 2 seconds, in case it changed), and a line to Gel
  // only when something changed, instead of Gel asking every half a second
  static System.Threading.Timer watch;
  static IGelEndpointVolume cached;
  static int cachedAt;
  static string seen;
  static int busy;
  public static bool Watch(bool on) {
    lock (typeof(GelAudio)) {
      if (watch != null) { watch.Dispose(); watch = null; }
      seen = null;
      if (on) watch = new System.Threading.Timer(_ => Tick(), null, 0, 200);
    }
    return on;
  }
  static void Tick() {
    if (System.Threading.Interlocked.Exchange(ref busy, 1) == 1) return;
    try {
      string now = "";
      float level = 0; bool muted = false;
      try {
        int t = Environment.TickCount;
        if (cached == null || unchecked(t - cachedAt) > 2000 || unchecked(t - cachedAt) < 0) {
          var old = cached;
          cached = Endpoint();
          cachedAt = t;
          if (old != null) { try { Marshal.ReleaseComObject(old); } catch (Exception) { } }
        }
        if (cached != null) {
          cached.GetMasterVolumeLevelScalar(out level);
          cached.GetMute(out muted);
          now = Fmt(level, muted);
        }
      } catch (Exception) { cached = null; now = ""; }
      if (now == seen) return;
      seen = now;
      string data = now == "" ? "{\"ok\":false,\"reason\":\"no-device\"}"
        : "{\"ok\":true,\"level\":" + level.ToString("R", System.Globalization.CultureInfo.InvariantCulture) + ",\"muted\":" + (muted ? "true" : "false") + "}";
      if (watch == null) return;
      try { Console.Out.WriteLine("{\"event\":\"volume\",\"data\":" + data + "}"); Console.Out.Flush(); } catch (Exception) { }
    } finally { System.Threading.Interlocked.Exchange(ref busy, 0); }
  }
  // "level|muted", or "" when there's no sound device
  public static string Get() {
    var v = Endpoint();
    if (v == null) return "";
    float level; bool muted;
    v.GetMasterVolumeLevelScalar(out level); v.GetMute(out muted);
    return Fmt(level, muted);
  }
  public static string Set(float level, int mute) {
    var v = Endpoint();
    if (v == null) return "";
    Guid ctx = Guid.Empty;
    if (level >= 0) v.SetMasterVolumeLevelScalar(level, ref ctx);
    if (mute >= 0) v.SetMute(mute == 1, ref ctx);
    return Get();
  }
}
'@
  $script:AudioReady = $true
}

function Invoke-Volume($a) {
  Initialize-Audio
  $level = -1.0
  if ($null -ne $a.level) {
    $level = [double]$a.level
    if ($level -lt 0 -or $level -gt 1) { throw 'The volume goes from 0 to 1.' }
  }
  $mute = -1
  if ($null -ne $a.mute) { $mute = [int][bool]$a.mute }
  try {
    $r = if ($level -ge 0 -or $mute -ge 0) { [GelAudio]::Set([float]$level, $mute) } else { [GelAudio]::Get() }
  } catch { $r = '' }
  if (-not $r) { return @{ ok = $false; reason = 'no-device' } }
  $p = $r.Split('|')
  return @{ ok = $true; level = [double]::Parse($p[0], [Globalization.CultureInfo]::InvariantCulture); muted = ($p[1] -eq '1') }
}

# ---------- The island as your taskbar ----------
# Windows' taskbars (one per screen) can be hidden and shown, and auto-hide set; while hidden, a
# timer inside this helper hides any taskbar Windows shows again (Explorer restarting, say).
# Open app windows are listed the way Alt+Tab picks them, and can be brought forward.
# Typing for island replies: keys go to whatever window is in front, so every step checks
# that it's Discord first
function Initialize-Type {
  if ($script:TypeReady) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class GelType {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  const uint KEYUP = 2, UNICODE = 4;
  public static long Foreground() { return GetForegroundWindow().ToInt64(); }
  public static int ProcessOf(long h) { uint pid; GetWindowThreadProcessId(new IntPtr(h), out pid); return (int)pid; }
  public static string Title(long h) { var sb = new StringBuilder(512); GetWindowText(new IntPtr(h), sb, 512); return sb.ToString(); }
  // Shift, Ctrl, Alt or the Windows key held down would turn typing into shortcuts
  public static bool ModifiersUp() {
    foreach (int vk in new[] { 0x10, 0x11, 0x12, 0x5B, 0x5C }) if ((GetAsyncKeyState(vk) & 0x8000) != 0) return false;
    return true;
  }
  static INPUT Key(ushort vk, bool up) { var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.dwFlags = up ? KEYUP : 0; return i; }
  static INPUT Char(char c, bool up) { var i = new INPUT(); i.type = 1; i.u.ki.wScan = c; i.u.ki.dwFlags = UNICODE | (up ? KEYUP : 0); return i; }
  static bool Send(INPUT[] list) { return SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(INPUT))) == list.Length; }
  public static bool Press(ushort vk) { return Send(new[] { Key(vk, false), Key(vk, true) }); }
  public static bool Combo(ushort mod, ushort vk) { return Send(new[] { Key(mod, false), Key(vk, false), Key(vk, true), Key(mod, true) }); }
  // Text goes in as characters, not keys, so it comes out the same on any keyboard layout
  public static bool Type(string text) {
    for (int at = 0; at < text.Length; at += 32) {
      int n = Math.Min(32, text.Length - at);
      var list = new INPUT[n * 2];
      for (int k = 0; k < n; k++) { list[k * 2] = Char(text[at + k], false); list[k * 2 + 1] = Char(text[at + k], true); }
      if (!Send(list)) return false;
      System.Threading.Thread.Sleep(8);
    }
    return true;
  }
}
'@
  $script:TypeReady = $true
}

function Initialize-Bar {
  if ($script:BarReady) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class GelBar {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct APPBARDATA { public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string c, string t);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder s, ref int n);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr h, ref int len, StringBuilder s);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);

  static System.Threading.Timer keeper;
  static readonly object gate = new object();

  public static List<IntPtr> Bars() {
    var l = new List<IntPtr>();
    IntPtr main = FindWindow("Shell_TrayWnd", null);
    if (main != IntPtr.Zero) l.Add(main);
    IntPtr h = IntPtr.Zero;
    while ((h = FindWindowEx(IntPtr.Zero, h, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero) l.Add(h);
    return l;
  }
  static APPBARDATA Bar() {
    var d = new APPBARDATA();
    d.cbSize = Marshal.SizeOf(typeof(APPBARDATA));
    d.hWnd = FindWindow("Shell_TrayWnd", null);
    return d;
  }
  public static int AutoHide() { var d = Bar(); return (SHAppBarMessage(4, ref d).ToInt64() & 1) != 0 ? 1 : 0; }
  public static void SetAutoHide(bool on) { var d = Bar(); d.lParam = new IntPtr(on ? 1 : 2); SHAppBarMessage(10, ref d); }
  public static int HideAll() { int n = 0; foreach (var b in Bars()) if (IsWindowVisible(b)) { ShowWindow(b, 0); n++; } return n; }
  public static void ShowAll() { foreach (var b in Bars()) ShowWindow(b, 8); }
  public static void Keep(bool on) {
    lock (gate) {
      if (keeper != null) { keeper.Dispose(); keeper = null; }
      if (on) keeper = new System.Threading.Timer(_ => { try { HideAll(); } catch (Exception) { } }, null, 0, 250);
    }
  }
  public static bool Keeping() { lock (gate) { return keeper != null; } }
  // "autohide|bars|visible"
  public static string State() { var bars = Bars(); int vis = 0; foreach (var b in bars) if (IsWindowVisible(b)) vis++; return AutoHide() + "|" + bars.Count + "|" + vis; }

  static string Clean(string s) { return (s ?? "").Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' '); }
  static string ClassOf(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, sb.Capacity); return sb.ToString(); }
  static void ProcInfo(uint pid, out string exe, out string aumid) {
    exe = ""; aumid = "";
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return;
    try {
      var sb = new StringBuilder(1024); int n = sb.Capacity;
      if (QueryFullProcessImageName(p, 0, sb, ref n)) exe = sb.ToString();
      var ab = new StringBuilder(512); int an = ab.Capacity;
      if (GetApplicationUserModelId(p, ref an, ab) == 0) aumid = ab.ToString();
    } finally { CloseHandle(p); }
  }
  // One line per app window, the way Alt+Tab picks them: hwnd, title, exe, aumid, minimised, in front
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmFrame(IntPtr h, int a, out RECT v, int size);
  public static string Windows() {
    var lines = new List<string>();
    IntPtr front = GetForegroundWindow();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int ex = GetWindowLong(h, -20);
      bool app = (ex & 0x40000) != 0;
      if (!app && ((ex & 0x80) != 0 || (ex & 0x08000000) != 0 || GetWindow(h, 4) != IntPtr.Zero)) return true;
      int cloaked = 0;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var tb = new StringBuilder(512);
      GetWindowText(h, tb, tb.Capacity);
      if (tb.Length == 0) return true;
      string cls = ClassOf(h);
      if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (cls == "ApplicationFrameWindow") {
        IntPtr core = FindWindowEx(h, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
        if (core != IntPtr.Zero) { uint cp; GetWindowThreadProcessId(core, out cp); if (cp != 0) pid = cp; }
      }
      string exe, aumid; ProcInfo(pid, out exe, out aumid);
      RECT r; GetWindowRect(h, out r);
      RECT f; if (DwmFrame(h, 9, out f, 16) != 0) f = r; // what you see of it, in real pixels
      GelHook.Seen(h.ToInt64(), tb.ToString());
      bool wants = h != front && GelHook.Flashing(h.ToInt64());
      lines.Add(h.ToInt64() + "\t" + Clean(tb.ToString()) + "\t" + Clean(exe) + "\t" + Clean(aumid) + "\t" + (IsIconic(h) ? "1" : "0") + "\t" + (h == front ? "1" : "0")
        + "\t" + (wants ? "1" : "0") + "\t" + ((r.L + r.R) / 2) + "," + ((r.T + r.B) / 2)
        + "\t" + f.L + "," + f.T + "," + f.R + "," + f.B);
      return true;
    }, IntPtr.Zero);
    return string.Join("\n", lines.ToArray());
  }
  // Asks an app window to close, as its own close button would (it can still ask to save)
  public static bool Close(long hwnd) {
    var h = new IntPtr(hwnd);
    if (!IsWindow(h) || !IsWindowVisible(h)) return false;
    return PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);
  }
  public static bool Focus(long hwnd) {
    var h = new IntPtr(hwnd);
    if (!IsWindow(h)) return false;
    if (IsIconic(h)) ShowWindow(h, 9);
    IntPtr fg = GetForegroundWindow();
    uint dummy;
    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out dummy);
    uint me = GetCurrentThreadId();
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    BringWindowToTop(h);
    bool ok = SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
    if (!ok) SwitchToThisWindow(h, true);
    return true;
  }
  public static bool Minimize(long hwnd) { var h = new IntPtr(hwnd); return IsWindow(h) && ShowWindow(h, 6); }
  static void Key(byte vk, bool up) { keybd_event(vk, 0, (uint)((vk == 0x5B ? 1 : 0) | (up ? 2 : 0)), new UIntPtr(0x47454C)); }
  // One of the shortcuts every app knows, in the window it was meant for and nowhere else
  public static bool Shortcut(long hwnd, byte mod, byte vk) {
    if (!Focus(hwnd)) return false;
    for (int i = 0; i < 20 && GetForegroundWindow().ToInt64() != hwnd; i++) System.Threading.Thread.Sleep(20);
    if (GetForegroundWindow().ToInt64() != hwnd) return false;
    System.Threading.Thread.Sleep(40);
    if (mod != 0) Key(mod, false);
    Key(vk, false); Key(vk, true);
    if (mod != 0) Key(mod, true);
    return true;
  }
  public static bool Zoom(long hwnd) { var h = new IntPtr(hwnd); if (!IsWindow(h)) return false; Focus(hwnd); return ShowWindow(h, IsZoomed(h) ? 9 : 3); }
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  // The Windows key, alone or with a letter: Start, Win+A, Win+N, Win+D
  public static void Win(byte letter) { Win(letter, false); }
  public static void Win(byte letter, bool shift) {
    Key(0x5B, false);
    if (shift) Key(0x10, false);
    if (letter != 0) { Key(letter, false); Key(letter, true); }
    if (shift) Key(0x10, true);
    Key(0x5B, true);
  }
}
// Which windows want attention: Windows tells the taskbar (and any other "shell hook" window)
// when an app flashes for you, and when that window is used again. On Windows 11 the flash
// reaches us as a redraw (6) rather than 0x8006, and a redraw also means a new title or icon:
// a redraw that isn't a new title, for a window that isn't in front, is taken as a flash.
public static class GelHook {
  delegate IntPtr WndProcD(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct WNDCLASS { public uint style; public WndProcD lpfnWndProc; public int cbClsExtra, cbWndExtra; public IntPtr hInstance, hIcon, hCursor, hbrBackground; public string lpszMenuName, lpszClassName; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClass(ref WNDCLASS c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int ex, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32.dll")] static extern IntPtr DefWindowProc(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
  [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  // Unlike GetWindowText, never sends the window a message, so a window that isn't answering can't hold this up
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int InternalGetWindowText(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] struct ABRECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] struct ABD { public int cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public ABRECT rc; public IntPtr lParam; }
  [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref ABD d);
  // Appbar notices come back as this message; wParam 2 is ABN_FULLSCREENAPP
  const uint APPBAR_MSG = 0x8007;
  static WndProcD proc;
  // News for Gel (see 'watch'): only once Gel asks for it, a burst of changes as one line
  public static volatile bool Events;
  public static bool AppBar;
  static System.Threading.Timer windowsSoon;
  static System.Threading.Timer coveredSoon;
  static void Emit(string ev, string data) {
    if (!Events) return;
    try { Console.Out.WriteLine("{\"event\":\"" + ev + "\",\"data\":" + data + "}"); Console.Out.Flush(); } catch (Exception) { }
  }
  static uint shellMsg;
  static bool started;
  static readonly Dictionary<long, bool> flashing = new Dictionary<long, bool>();
  static readonly Dictionary<long, string> titles = new Dictionary<long, string>();
  static readonly Dictionary<long, int> born = new Dictionary<long, int>();
  public static bool Registered;
  static readonly System.Threading.ManualResetEvent ready = new System.Threading.ManualResetEvent(false);
  public static void Start() {
    if (started) { ready.WaitOne(3000); return; }
    started = true;
    var t = new System.Threading.Thread(() => {
      proc = Proc;
      var wc = new WNDCLASS();
      wc.lpfnWndProc = proc;
      wc.hInstance = GetModuleHandle(null);
      wc.lpszClassName = "GelShellHook";
      RegisterClass(ref wc);
      shellMsg = RegisterWindowMessage("SHELLHOOK");
      // A hidden top-level window: Windows only sends these to top-level windows
      IntPtr h = CreateWindowEx(0x80, "GelShellHook", "Gel", 0, 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, wc.hInstance, IntPtr.Zero);
      Registered = h != IntPtr.Zero && RegisterShellHookWindow(h);
      windowsSoon = new System.Threading.Timer(_ => Emit("windows-changed", "{}"), null, System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite);
      coveredSoon = new System.Threading.Timer(_ => Emit("covered-maybe", "{}"), null, System.Threading.Timeout.Infinite, System.Threading.Timeout.Infinite);
      // Told when a full-screen app opens or closes, the way Windows' own taskbar is (no space is reserved)
      if (h != IntPtr.Zero) {
        var d = new ABD();
        d.cbSize = Marshal.SizeOf(typeof(ABD));
        d.hWnd = h;
        d.uCallbackMessage = APPBAR_MSG;
        AppBar = SHAppBarMessage(0, ref d) != IntPtr.Zero;
      }
      ready.Set();
      MSG m;
      while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref m); DispatchMessage(ref m); }
    });
    t.IsBackground = true;
    t.Start();
    // Registered (and listening) before anyone asks
    ready.WaitOne(3000);
  }
  // The last few messages, for working out what Windows sends on a PC
  static readonly List<string> recent = new List<string>();
  static string TitleOf(IntPtr h) {
    var sb = new StringBuilder(512);
    InternalGetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
  static IntPtr Proc(IntPtr h, uint m, IntPtr w, IntPtr l) {
    // ABN_FULLSCREENAPP: a full-screen app opened or closed
    if (m == APPBAR_MSG && w.ToInt64() == 2) { if (coveredSoon != null) coveredSoon.Change(100, System.Threading.Timeout.Infinite); return IntPtr.Zero; }
    if (shellMsg != 0 && m == shellMsg) {
      long code = w.ToInt64(), hwnd = l.ToInt64();
      // Read first, then take the lock only to update what Gel knows
      bool redraw = code == 6 || code == 0x8006;
      string now = (redraw || code == 1) ? TitleOf(l) : null;
      bool inFront = redraw && GetForegroundWindow() == l;
      int tick = Environment.TickCount;
      bool wants = false;
      lock (flashing) {
        recent.Add(code.ToString("x") + ":" + hwnd);
        if (recent.Count > 40) recent.RemoveAt(0);
        if (redraw) {
          string was;
          // Only windows Gel already knows: a window being made redraws a few times first
          bool known = titles.TryGetValue(hwnd, out was);
          if (known) titles[hwnd] = now;
          int bornAt;
          bool settling = born.TryGetValue(hwnd, out bornAt) && unchecked(tick - bornAt) < 2000;
          if (!inFront && (code == 0x8006 || (known && was == now && !settling))) { wants = !flashing.ContainsKey(hwnd); flashing[hwnd] = true; }
        }
        else if (code == 4 || code == 0x8004) flashing.Remove(hwnd);
        else if (code == 2) { flashing.Remove(hwnd); titles.Remove(hwnd); born.Remove(hwnd); }
        else if (code == 1) { titles[hwnd] = now; born[hwnd] = tick; }
      }
      // News, outside the lock: an app wanting you at once; other changes after a short pause
      if (wants) Emit("attention", "{\"hwnd\":" + hwnd + "}");
      if (code == 1 || code == 2 || code == 4 || code == 0x8004 || code == 13 || code == 14 || code == 16) {
        if (windowsSoon != null) windowsSoon.Change(150, System.Threading.Timeout.Infinite);
      }
      // 5 (HSHELL_GETMINRECT): a window being maximised, minimised or restored
      if (code == 5 || code == 2 || code == 4 || code == 0x8004 || code == 16) {
        if (coveredSoon != null) coveredSoon.Change(100, System.Threading.Timeout.Infinite);
      }
    }
    return DefWindowProc(h, m, w, l);
  }
  public static bool Flashing(long hwnd) { lock (flashing) return flashing.ContainsKey(hwnd); }
  // Titles of the windows in Gel's list, so a later redraw can be told apart from a new title.
  // Only windows not known yet: a title change is learnt from its own redraw.
  public static void Seen(long hwnd, string title) { lock (flashing) { if (!titles.ContainsKey(hwnd)) titles[hwnd] = title; } }
  public static string Recent() { lock (flashing) return string.Join(" ", recent.ToArray()); }
}
'@
  $script:BarReady = $true
  [GelHook]::Start()
}

function Get-BarState {
  Initialize-Bar
  $p = [GelBar]::State().Split('|')
  return @{ autohide = [int]$p[0]; bars = [int]$p[1]; visible = [int]$p[2]; keeping = [GelBar]::Keeping() }
}

$AppIdPattern = '^([A-Za-z0-9][A-Za-z0-9.\-]*_[a-z0-9]{13})!([A-Za-z0-9._\-]+)$'

# The icon of a Microsoft Store app, from its package
function Get-AppLogo([string]$aumid) {
  if ($aumid -notmatch $AppIdPattern) { throw "That isn't an app id." }
  $family = $Matches[1]; $appId = $Matches[2]
  $pkg = Get-AppxPackage | Where-Object { $_.PackageFamilyName -eq $family } | Select-Object -First 1
  if (-not $pkg) { return $null }
  [xml]$m = Get-Content -LiteralPath (Join-Path $pkg.InstallLocation 'AppxManifest.xml') -Raw
  $app = @($m.Package.Applications.Application) | Where-Object { $_.Id -eq $appId } | Select-Object -First 1
  if (-not $app) { return $null }
  $logo = [string]$app.VisualElements.Square44x44Logo
  if (-not $logo) { $logo = [string]$app.VisualElements.Square150x150Logo }
  if (-not $logo) { return $null }
  $base = Join-Path $pkg.InstallLocation $logo
  $dir = Split-Path -Parent $base
  $stem = [IO.Path]::GetFileNameWithoutExtension($base)
  $ext = [IO.Path]::GetExtension($base)
  $files = @(Get-ChildItem -LiteralPath $dir -Filter "$stem*$ext" -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'contrast|altform-lightunplated' })
  $sized = @($files | Where-Object { $_.Name -match 'targetsize-(\d+)' } | ForEach-Object { @{ f = $_.FullName; n = [int]([regex]::Match($_.Name, 'targetsize-(\d+)').Groups[1].Value) } } | Where-Object { $_.n -le 64 } | Sort-Object { $_.n } -Descending)
  if ($sized.Count) { return $sized[0].f }
  if ($files.Count) { return $files[0].FullName }
  if (Test-Path -LiteralPath $base) { return $base }
  return $null
}

# Gel's own copy of TranslucentTB lives in %LOCALAPPDATA%\Gel\TranslucentTB. Stopping it and
# adding it to start-up is only allowed for that copy.
function Assert-GelTtb([string]$exe) {
  $ttbHome = Join-Path $env:LOCALAPPDATA 'Gel\TranslucentTB'
  $full = [IO.Path]::GetFullPath($exe)
  if (-not $full.StartsWith($ttbHome + '\', [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $full) -ne 'TranslucentTB.exe') {
    throw "That isn't Gel's TranslucentTB."
  }
  return $full
}

function Invoke-Gel([string]$cmd, $a) {
  switch ($cmd) {
    'ping' { return @{ pong = $true; dataDir = $DataDir; bits = [IntPtr]::Size * 8 } }
    # Lets go of what getting ready left behind (compiling Gel's Windows code, loading Windows' music and sound parts)
    'tidy' {
      $me = [Diagnostics.Process]::GetCurrentProcess()
      $before = $me.PrivateMemorySize64
      [GC]::Collect()
      [GC]::WaitForPendingFinalizers()
      [GC]::Collect()
      $me.Refresh()
      return @{ before = [long]($before / 1MB); after = [long]($me.PrivateMemorySize64 / 1MB) }
    }
    'reg-get' { return ,(Get-RegValues $a.items) }
    'reg-set' { return (Set-RegValues $a.items) }
    'broadcast' {
      $area = [string]$a.area
      if (@('ImmersiveColorSet', 'TraySettings', 'WindowsThemeElement', 'Policy') -notcontains $area) { throw "Unknown setting area $area" }
      return [GelDesk]::Broadcast($area)
    }
    'set-wallpaper' {
      $p = [string]$a.path
      if ($p -notmatch '\.(png|jpe?g|jfif|bmp|gif|webp)$') { throw "That isn't a picture Windows can use as a wallpaper." }
      if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "The wallpaper file is missing." }
      if (-not [GelDesk]::SetWallpaper($p)) { throw "Windows didn't take the new wallpaper." }
      return $true
    }
    'clear-wallpaper' {
      # A plain colour background: Windows has no picture at all
      if (-not [GelDesk]::SetWallpaper('')) { throw "Windows didn't take the change." }
      return $true
    }
    'refresh-wallpaper' { [GelDesk]::RefreshWallpaper(); return $true }
    'desktop-mode' { return [GelDesk]::DesktopMode() }
    'attach' {
      $how = [string]$a.how
      if (@('', 'progman') -notcontains $how) { throw "Unknown way to attach $how" }
      return [GelDesk]::Attach([long]$a.hwnd, [int]$a.x, [int]$a.y, [int]$a.w, [int]$a.h, $how)
    }
    'is-attached' { return [GelDesk]::IsAttached([long]$a.hwnd) }
    'covered' {
      $parts = [GelDesk]::Covered().Split('|')
      $box = { param($t) if (-not $t) { return $null }; $n = $t.Split(',') | ForEach-Object { [int]$_ }; return @{ left = $n[0]; top = $n[1]; right = $n[2]; bottom = $n[3] } }
      # whole = the window in front fills its entire screen (a full-screen game or video),
      # not just the space above the taskbar like a maximised window
      $whole = ($parts[2] -eq '1')
      # screens = every screen some window covers, in front or not (the wallpaper there can rest)
      $screens = @(if ($parts.Count -gt 5 -and $parts[5]) { foreach ($t in $parts[5].Split(';')) { & $box $t } })
      return @{ full = ($parts[0] -eq '1'); rect = (& $box $parts[1]); whole = $whole; screen = (& $box $parts[3]); zoomed = ($parts[4] -eq '1'); screens = $screens }
    }
    'ttb' { return (Get-TranslucentTB) }
    'media' { return (Get-NowPlaying ([string]$a.known)) }
    'media-control' { return (Invoke-MediaControl ([string]$a.action) $a.position) }
    'volume' { return (Invoke-Volume $a) }
    'volume-watch' { Initialize-Audio; return [GelAudio]::Watch([bool]$a.on) }
    'taskbar-state' { return (Get-BarState) }
    'taskbar-hide' {
      Initialize-Bar
      $ah = [int]$a.autohide
      if ($a.hide -eq $true) {
        if ($ah -eq 1) { [GelBar]::SetAutoHide($true) } elseif ($ah -eq 0) { [GelBar]::SetAutoHide($false) }
        $null = [GelBar]::HideAll()
        [GelBar]::Keep($true)
        # Explorer redraws the taskbar as it takes in auto-hide; the timer hides it again, so
        # answer once it has settled
        Start-Sleep -Milliseconds 300
        for ($i = 0; $i -lt 12; $i++) {
          if ((Get-BarState).visible -eq 0) { break }
          Start-Sleep -Milliseconds 100
        }
      } else {
        [GelBar]::Keep($false)
        [GelBar]::ShowAll()
        if ($ah -eq 1) { [GelBar]::SetAutoHide($true) } elseif ($ah -eq 0) { [GelBar]::SetAutoHide($false) }
      }
      return (Get-BarState)
    }
    'pins-raw' {
      $dir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
      $lnks = @(Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
      $fav = $null
      try {
        $v = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband' -Name Favorites -ErrorAction Stop).Favorites
        if ($v) { $fav = [Convert]::ToBase64String([byte[]]$v) }
      } catch { $fav = $null }
      $apps = @()
      try { $apps = @(Get-StartApps | ForEach-Object { @{ name = [string]$_.Name; id = [string]$_.AppID } }) } catch { $apps = @() }
      return @{ dir = $dir; lnks = $lnks; favorites = $fav; apps = $apps }
    }
    'app-logo' { return (Get-AppLogo ([string]$a.aumid)) }
    'windows' { Initialize-Bar; return [GelBar]::Windows() }
    'focus' { Initialize-Bar; return [GelBar]::Focus([long]$a.hwnd) }
    'close-window' {
      # Only a window in Gel's own list of app windows (the dock's), never anything else
      Initialize-Bar
      $hwnd = [long]$a.hwnd
      $listed = @([GelBar]::Windows() -split "`n" | Where-Object { $_.StartsWith("$hwnd`t") })
      if (-not $listed.Count) { return $false }
      return [GelBar]::Close($hwnd)
    }
    'minimize' { Initialize-Bar; return [GelBar]::Minimize([long]$a.hwnd) }
    'hook-state' { Initialize-Bar; return @{ registered = [GelHook]::Registered; recent = [GelHook]::Recent() } }
    # News without being asked: windows opening and closing, full-screen apps, apps wanting you
    'watch' { Initialize-Bar; [GelHook]::Events = $true; return @{ registered = [GelHook]::Registered; appbar = [GelHook]::AppBar } }
    'keys' {
      Initialize-Bar
      $letters = @{ start = 0; quick = 0x41; notifications = 0x4E; desktop = 0x44; search = 0x53; taskview = 0x09; tray = 0x42; taskbar = 0x54; project = 0x50; screenshot = 0x53; record = 0x52 }
      $name = [string]$a.name
      if (-not $letters.ContainsKey($name)) { throw "Unknown keys $name" }
      [GelBar]::Win([byte]$letters[$name], (@('screenshot', 'record') -contains $name))
      return $true
    }
    'foreground' { Initialize-Type; return [GelType]::Foreground() }
    'discord-reply' {
      # Opens the chat in Discord (its own link, or Ctrl+K and the name), waits until Discord's
      # title shows that chat, types the reply and presses Enter, then goes back. Nothing is typed
      # unless Discord is in front, and the reply isn't typed unless the title shows the chat.
      Initialize-Bar; Initialize-Type
      $text = [string]$a.text
      $query = [string]$a.query
      $expect = @(@($a.expect) | ForEach-Object { [string]$_ } | Where-Object { $_ })
      $avoid = @(@($a.avoid) | ForEach-Object { [string]$_ } | Where-Object { $_ })
      if (-not $text -or $text.Length -gt 2000 -or $text -match '[\x00-\x1f]') { throw "That message can't be sent." }
      if (-not $expect.Count -or -not $query) { throw "Gel doesn't know which chat that is." }
      $win = 0
      foreach ($line in ([GelBar]::Windows() -split "`n")) {
        $p = $line.Split("`t")
        if ($p.Count -ge 6 -and ([IO.Path]::GetFileName($p[2]) -match '^Discord(PTB|Canary|Development)?\.exe$')) { $win = [long]$p[0]; break }
      }
      if (-not $win) { return @{ ok = $false; reason = 'closed' } }
      $dpid = [GelType]::ProcessOf($win)
      $inDiscord = { $fg = [GelType]::Foreground(); ($fg -ne 0) -and ([GelType]::ProcessOf($fg) -eq $dpid) }
      $isChat = {
        $t = [GelType]::Title($win).ToLowerInvariant()
        $missing = @($expect | Where-Object { -not $t.Contains($_.ToLowerInvariant()) })
        $bad = @($avoid | Where-Object { $t.Contains($_.ToLowerInvariant()) })
        ($missing.Count -eq 0) -and ($bad.Count -eq 0)
      }
      for ($i = 0; $i -lt 30 -and -not [GelType]::ModifiersUp(); $i++) { Start-Sleep -Milliseconds 50 }
      [void][GelBar]::Focus($win)
      Start-Sleep -Milliseconds 250
      if (-not (& $inDiscord)) { return @{ ok = $false; reason = 'focus' } }
      if (-not (& $isChat)) {
        if ($a.url -and ([string]$a.url) -match '^discord://-/channels/(@me|\d+)/\d+$') {
          Start-Process ([string]$a.url)
        } else {
          [void][GelType]::Combo(0x11, 0x4B)
          Start-Sleep -Milliseconds 350
          if (-not (& $inDiscord)) { return @{ ok = $false; reason = 'focus' } }
          [void][GelType]::Type($query)
          Start-Sleep -Milliseconds 500
          if (-not (& $inDiscord)) { return @{ ok = $false; reason = 'focus' } }
          [void][GelType]::Press(0x0D)
        }
        $found = $false
        for ($i = 0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 100; if (& $isChat) { $found = $true; break } }
        if (-not $found) { return @{ ok = $false; reason = 'chat' } }
        Start-Sleep -Milliseconds 300
      }
      if (-not (& $inDiscord) -or -not (& $isChat)) { return @{ ok = $false; reason = 'focus' } }
      [void][GelType]::Type($text)
      Start-Sleep -Milliseconds 150
      if (-not (& $inDiscord) -or -not (& $isChat)) { return @{ ok = $false; reason = 'typed' } }
      [void][GelType]::Press(0x0D)
      Start-Sleep -Milliseconds 200
      if ($a.back) { [void][GelBar]::Focus([long]$a.back) }
      return @{ ok = $true }
    }
    'launch' {
      $id = [string]$a.aumid
      if ($id -notmatch $AppIdPattern) { throw "That isn't an app id." }
      Start-Process ('shell:AppsFolder\' + $id)
      return $true
    }
    'launch-app' {
      # A notification's app: only an app id Windows itself lists, opened the way Start does
      $id = [string]$a.id
      if (-not $id -or $id.Length -gt 300) { throw "That isn't an app id." }
      $known = $id -match $AppIdPattern
      if (-not $known) { $known = [bool](Get-StartApps | Where-Object { $_.AppID -eq $id } | Select-Object -First 1) }
      if (-not $known) { throw "Windows doesn't list that app." }
      Start-Process ('shell:AppsFolder\' + $id)
      return $true
    }
    'ttb-stop' {
      $exe = Assert-GelTtb ([string]$a.exe)
      $procs = @(Get-Process -Name 'TranslucentTB' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and ($_.Path -ieq $exe) })
      foreach ($p in $procs) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
      return $procs.Count
    }
    'ttb-startup' {
      $exe = Assert-GelTtb ([string]$a.exe)
      $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'TranslucentTB (Gel).lnk'
      if ($a.on -eq $true) {
        $shell = New-Object -ComObject WScript.Shell
        $sc = $shell.CreateShortcut($lnk)
        $sc.TargetPath = $exe
        $sc.WorkingDirectory = Split-Path -Parent $exe
        $sc.Description = 'Glass taskbar, set up by Gel'
        $sc.Save()
      } else {
        Remove-Item -LiteralPath $lnk -ErrorAction SilentlyContinue
      }
      return (Test-Path -LiteralPath $lnk)
    }
    'ttb-launch' {
      $family = [string]$a.family
      $appId = [string]$a.appId
      $exe = [string]$a.exe
      if ($family) {
        if ($family -notmatch '^[\w.\-]+$' -or $appId -notmatch '^[\w.\-]+$') { throw "That doesn't look like TranslucentTB." }
        Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$family!$appId"
        return $true
      }
      if ($exe -and (Split-Path -Leaf $exe) -eq 'TranslucentTB.exe' -and (Test-Path -LiteralPath $exe -PathType Leaf)) {
        Start-Process -FilePath $exe
        return $true
      }
      throw "Gel couldn't find TranslucentTB to open it."
    }
    'shortcut' {
      Initialize-Bar
      $keys = @{ new = 0x4E; open = 0x4F; save = 0x53; print = 0x50; tab = 0x54; undo = 0x5A; redo = 0x59; cut = 0x58; copy = 0x43; paste = 0x56; all = 0x41; find = 0x46; bigger = 0xBB; smaller = 0xBD; actual = 0x30; reload = 0x52 }
      $name = [string]$a.name
      $hwnd = [long]$a.hwnd
      if ($name -eq 'zoom') { return [GelBar]::Zoom($hwnd) }
      if ($name -eq 'full') { return [GelBar]::Shortcut($hwnd, 0, 0x7A) }
      if ($name -eq 'left') { return [GelBar]::Shortcut($hwnd, 0x5B, 0x25) }
      if ($name -eq 'right') { return [GelBar]::Shortcut($hwnd, 0x5B, 0x27) }
      if (-not $keys.ContainsKey($name)) { throw "Unknown shortcut $name" }
      return [GelBar]::Shortcut($hwnd, 0x11, [byte]$keys[$name])
    }
    'win-key' { Initialize-GlassKey; [GelGlass.WinKey]::Middle = [uint16]$(if ($a.f) { 0x6F + [int]$a.f } else { 0 }); [GelGlass.WinKey]::Settings = [uint16]$(if ($a.i) { 0x6F + [int]$a.i } else { 0 }); return [GelGlass.WinKey]::Set([bool]$a.on) }
    'bar-space' { Initialize-GlassBar; return [GelGlass.TopBar]::Set([string]$a.places) }
    default {
      if ($cmd -like 'glass-*') { return ,(Invoke-Glass $cmd $a) }
      throw "Unknown request $cmd"
    }
  }
}

# The glass dock, search and control centre
. (Join-Path $PSScriptRoot 'glass.ps1')

[Console]::Out.WriteLine(('{"ready":true,"letgo":' + $letGo + '}'))
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $result = Invoke-Gel ([string]$req.cmd) $req.args
    $answer = @{ id = $id; ok = $true; result = $result }
  } catch {
    $answer = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  [Console]::Out.WriteLine(($answer | ConvertTo-Json -Compress -Depth 8))
  [Console]::Out.Flush()
}
# Gel has gone: the room for the glass bar goes back
if ($script:GlassBar) { $null = [GelGlass.TopBar]::Set('') }
