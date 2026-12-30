// Room for the glass bar: Windows keeps the strip along the top of a screen free, the way it does
// for its own taskbar, so desktop icons and maximised windows start below the bar. Given back when
// the list is empty, when Gel goes (helper.ps1 ends) and when this program ends. C# 5, plain ASCII.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace GelGlass {
  public static class TopBar {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct APPBARDATA { public uint cbSize; public IntPtr hWnd; public uint uCallbackMessage; public uint uEdge; public RECT rc; public IntPtr lParam; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; public uint p; }
    [DllImport("shell32.dll")] static extern IntPtr SHAppBarMessage(uint msg, ref APPBARDATA d);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int ex, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint m, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);

    static readonly object gate = new object();
    static string now = "";
    static Thread thread;
    static uint threadId;

    static APPBARDATA About(IntPtr h) { var d = new APPBARDATA(); d.cbSize = (uint)Marshal.SizeOf(typeof(APPBARDATA)); d.hWnd = h; d.uCallbackMessage = 0x8001; d.uEdge = 1; return d; }

    // "x,y,width,height;..." in screen pixels; empty gives the room back
    public static int Set(string places) {
      lock (gate) {
        places = places ?? "";
        if (places == now) return Count(places);
        if (thread != null) { PostThreadMessage(threadId, 0x0012, IntPtr.Zero, IntPtr.Zero); thread.Join(4000); thread = null; }
        now = places;
        if (places == "") return 0;
        var up = new ManualResetEvent(false);
        thread = new Thread(() => Run(places, up));
        thread.IsBackground = true;
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        up.WaitOne(4000);
        return Count(places);
      }
    }
    static int Count(string places) { return places == "" ? 0 : places.Split(';').Length; }

    static void Run(string places, ManualResetEvent up) {
      var made = new List<IntPtr>();
      try {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        threadId = GetCurrentThreadId();
        foreach (var p in places.Split(';')) {
          var n = Array.ConvertAll(p.Split(','), int.Parse);
          var h = CreateWindowEx(0x80, "Static", "Gel glass room", unchecked((int)0x80000000), n[0], n[1], n[2], n[3], IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
          if (h == IntPtr.Zero) continue;
          var d = About(h);
          if (SHAppBarMessage(0, ref d) == IntPtr.Zero) { DestroyWindow(h); continue; }
          made.Add(h);
          d.rc.L = n[0]; d.rc.T = n[1]; d.rc.R = n[0] + n[2]; d.rc.B = n[1] + n[3];
          SHAppBarMessage(2, ref d);
          d.rc.B = d.rc.T + n[3];
          SHAppBarMessage(3, ref d);
        }
        up.Set();
        MSG m;
        while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) DispatchMessage(ref m);
      } catch (Exception) { } finally {
        foreach (var h in made) { var d = About(h); SHAppBarMessage(1, ref d); DestroyWindow(h); }
        up.Set();
      }
    }
  }
}
