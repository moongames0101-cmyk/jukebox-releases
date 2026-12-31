// Pictures of apps at any size, the recycle bin, and how bright the screens are, for Gel's glass
// dock and control centre. Compiled by desktop/glass.ps1 when first needed (C# 5, plain ASCII).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

namespace GelGlass {
  public static class Shell {
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SystemParametersInfo(uint what, uint n, IntPtr v, uint how);
    // Mouse pointers changed in the registry: Windows reads them again
    public static bool Pointers() { return SystemParametersInfo(0x57, 0, IntPtr.Zero, 2); }
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool ReadSetting(uint what, uint n, ref int v, uint how);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int n);
    // The mouse: how fast (1 to 20), lines a notch scrolls, and whether the right button is the main one
    public static int[] Mouse(int speed, int lines, int swap) {
      if (speed > 0) SystemParametersInfo(0x71, 0, new IntPtr(speed), 3);
      if (lines > 0) SystemParametersInfo(0x69, (uint)lines, IntPtr.Zero, 3);
      if (swap >= 0) SystemParametersInfo(0x21, (uint)swap, IntPtr.Zero, 3);
      int s = 10, l = 3; ReadSetting(0x70, 0, ref s, 0); ReadSetting(0x68, 0, ref l, 0);
      return new[] { s, l, GetSystemMetrics(23) != 0 ? 1 : 0 };
    }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)] struct BITMAPOBJ { public int type, width, height, widthBytes; public ushort planes, bits; public IntPtr data; }
    [StructLayout(LayoutKind.Sequential)] struct BININFO { public int cbSize; public long size, items; }
    [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IImages { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr bitmap); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string path, IntPtr ctx, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IImages item);
    [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int n, out BITMAPOBJ b);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHQueryRecycleBin(string root, ref BININFO info);

    // The picture Windows shows for a file, a shortcut or "shell:AppsFolder\<app id>", as a PNG
    public static string Icon(string what, int size) {
      Guid iid = typeof(IImages).GUID; IImages item; IntPtr h;
      if (SHCreateItemFromParsingName(what, IntPtr.Zero, ref iid, out item) != 0 || item == null) return "";
      SIZE s; s.cx = size; s.cy = size;
      if (item.GetImage(s, 4, out h) != 0 || h == IntPtr.Zero) return "";
      try {
        BITMAPOBJ b;
        if (GetObject(h, Marshal.SizeOf(typeof(BITMAPOBJ)), out b) == 0 || b.bits != 32 || b.data == IntPtr.Zero) {
          using (var plain = Image.FromHbitmap(h)) return Png(plain);
        }
        // Windows gives it upside down, with see-through already multiplied in
        using (var raw = new Bitmap(b.width, b.height, b.widthBytes, PixelFormat.Format32bppPArgb, b.data))
        using (var copy = new Bitmap(b.width, b.height, PixelFormat.Format32bppArgb)) {
          using (var g = Graphics.FromImage(copy)) g.DrawImage(raw, new Rectangle(0, 0, b.width, b.height));
          copy.RotateFlip(RotateFlipType.RotateNoneFlipY);
          return Png(copy);
        }
      } finally { DeleteObject(h); }
    }
    static string Png(Image i) { using (var m = new MemoryStream()) { i.Save(m, ImageFormat.Png); return Convert.ToBase64String(m.ToArray()); } }

    // How many things are in the bin (-1: Windows didn't say)
    public static long Bin() {
      var b = new BININFO(); b.cbSize = Marshal.SizeOf(typeof(BININFO));
      return SHQueryRecycleBin(null, ref b) == 0 ? b.items : -1;
    }
  }

  // Screens on a cable, over DDC/CI (a laptop's own screen goes through WMI, in glass.ps1)
  public static class Screens {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PHYSICAL { public IntPtr h; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string name; }
    delegate bool MonProc(IntPtr mon, IntPtr dc, IntPtr rect, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonProc f, IntPtr l);
    [DllImport("dxva2.dll")] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr mon, out uint n);
    [DllImport("dxva2.dll", CharSet = CharSet.Unicode)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr mon, uint n, [Out] PHYSICAL[] list);
    [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint n, PHYSICAL[] list);
    [DllImport("dxva2.dll")] static extern bool GetMonitorBrightness(IntPtr h, out uint min, out uint now, out uint max);
    [DllImport("dxva2.dll")] static extern bool SetMonitorBrightness(IntPtr h, uint v);
    // want: 0 to 100, or -1 to only look. Returns the first screen's brightness, -1 when none can say
    public static int Brightness(int want) {
      int first = -1;
      var mons = new List<IntPtr>();
      EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr m, IntPtr dc, IntPtr r, IntPtr l) { mons.Add(m); return true; }, IntPtr.Zero);
      foreach (var m in mons) {
        uint n;
        if (!GetNumberOfPhysicalMonitorsFromHMONITOR(m, out n) || n == 0) continue;
        var list = new PHYSICAL[n];
        if (!GetPhysicalMonitorsFromHMONITOR(m, n, list)) continue;
        try {
          foreach (var p in list) {
            uint min, now, max;
            if (!GetMonitorBrightness(p.h, out min, out now, out max) || max <= min) continue;
            if (want >= 0) { now = min + (uint)Math.Round((max - min) * (want / 100.0)); if (!SetMonitorBrightness(p.h, now)) continue; }
            if (first < 0) first = (int)Math.Round((now - min) * 100.0 / (max - min));
          }
        } finally { DestroyPhysicalMonitors(n, list); }
      }
      return first;
    }
  }
}
