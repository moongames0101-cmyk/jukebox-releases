// Throwaway: a tray icon that logs clicks, and a window that flashes for attention.
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class TrayTest : Form {
  [StructLayout(LayoutKind.Sequential)] struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO fi);
  readonly string log;
  NotifyIcon icon;
  public TrayTest(string logPath) {
    log = logPath;
    Text = "Gel flash test";
    Width = 300; Height = 120;
    icon = new NotifyIcon();
    icon.Icon = SystemIcons.Information;
    icon.Text = "Gel tray test";
    icon.Visible = true;
    icon.MouseUp += (s, e) => File.AppendAllText(log, "tray " + e.Button + "\n");
    var menu = new ContextMenuStrip();
    menu.Items.Add("Gel test item", null, (s, e) => File.AppendAllText(log, "menu item\n"));
    icon.ContextMenuStrip = menu;
    menu.Opened += (s, e) => File.AppendAllText(log, "menu opened\n");
    var t = new Timer(); t.Interval = 6000; t.Tick += (s, e) => { t.Stop(); var fi = new FLASHWINFO(); fi.cbSize = (uint)Marshal.SizeOf(fi); fi.hwnd = Handle; fi.dwFlags = 3 | 12; fi.uCount = 0; FlashWindowEx(ref fi); File.AppendAllText(log, "flashed " + Handle.ToInt64() + "\n"); };
    t.Start();
    FormClosed += (s, e) => icon.Dispose();
  }
  [STAThread] public static void Main(string[] a) { Application.Run(new TrayTest(a[0])); }
}
