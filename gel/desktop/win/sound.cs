// Sound for Gel's glass Sound panel: the outputs Windows has, which one is in use, and each app's
// own volume. Compiled by desktop/glass.ps1 the first time it's asked for (C# 5, plain ASCII).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace GelGlass {
  [StructLayout(LayoutKind.Sequential)] public struct PKey { public Guid fmt; public int pid; public PKey(string g, int p) { fmt = new Guid(g); pid = p; } }
  [StructLayout(LayoutKind.Sequential)] public struct PVar { public ushort vt, r1, r2, r3; public IntPtr p, q; }

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDevEnum {
    [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IDevList list);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDev dev);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IDev dev);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDevList { [PreserveSig] int GetCount(out uint n); [PreserveSig] int Item(uint i, out IDev dev); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IDev {
    [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    [PreserveSig] int OpenPropertyStore(int access, out IProps props);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetState(out int state);
  }
  [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IProps { [PreserveSig] int GetCount(out uint n); [PreserveSig] int GetAt(uint i, out PKey k); [PreserveSig] int GetValue(ref PKey k, out PVar v); }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DevEnum { }

  // Windows' own Settings app uses this to change the output; it has no documented way
  [Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicy {
    [PreserveSig] int N1(); [PreserveSig] int N2(); [PreserveSig] int N3(); [PreserveSig] int N4(); [PreserveSig] int N5();
    [PreserveSig] int N6(); [PreserveSig] int N7(); [PreserveSig] int N8(); [PreserveSig] int N9(); [PreserveSig] int N10();
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
  }
  [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class Policy { }

  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISessions { [PreserveSig] int N1(); [PreserveSig] int N2(); [PreserveSig] int GetSessionEnumerator(out ISessionList list); }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISessionList { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object s); }
  [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISession {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string s);
    [PreserveSig] int N3(); [PreserveSig] int N4(); [PreserveSig] int N5(); [PreserveSig] int N6(); [PreserveSig] int N7(); [PreserveSig] int N8(); [PreserveSig] int N9();
    [PreserveSig] int N10(); [PreserveSig] int N11();
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid ctx); [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool on, ref Guid ctx); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool on);
  }

  public static class Sound {
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PVar v);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder s, ref int n);

    static string Clean(string s) { return (s ?? "").Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' '); }
    static string Prop(IProps p, string fmt, int pid) {
      var k = new PKey(fmt, pid); PVar v;
      if (p.GetValue(ref k, out v) != 0) return "";
      try {
        if (v.vt == 31) return Marshal.PtrToStringUni(v.p) ?? "";
        if (v.vt == 19) return ((uint)(v.p.ToInt64() & 0xffffffff)).ToString();
        return "";
      } finally { PropVariantClear(ref v); }
    }
    static string DefaultId() {
      IDev d; string id;
      if (((IDevEnum)(new DevEnum())).GetDefaultAudioEndpoint(0, 1, out d) != 0 || d == null) return "";
      return d.GetId(out id) == 0 ? id : "";
    }
    // One line per output: id, name, kind of thing it is (Windows' form factor number), how it's connected, in use
    public static string Outputs() {
      var lines = new List<string>();
      string now = DefaultId();
      IDevList list; uint n;
      if (((IDevEnum)(new DevEnum())).EnumAudioEndpoints(0, 1, out list) != 0 || list.GetCount(out n) != 0) return "";
      for (uint i = 0; i < n; i++) {
        IDev d; string id; IProps p;
        if (list.Item(i, out d) != 0 || d.GetId(out id) != 0 || d.OpenPropertyStore(0, out p) != 0) continue;
        const string DEV = "a45c254e-df1c-4efd-8020-67d146a850e0";
        lines.Add(id + "\t" + Clean(Prop(p, DEV, 14)) + "\t" + Prop(p, "1da5d803-d492-4edd-8c23-e0c0ffee7f0e", 0) + "\t" + Clean(Prop(p, DEV, 24)) + "\t" + (id == now ? "1" : "0"));
      }
      return string.Join("\n", lines.ToArray());
    }
    public static bool Use(string id) {
      IDev d;
      if (((IDevEnum)(new DevEnum())).GetDevice(id, out d) != 0 || d == null) return false;
      var p = (IPolicy)(new Policy());
      bool ok = true;
      for (int role = 0; role < 3; role++) ok = p.SetDefaultEndpoint(id, role) == 0 && ok;
      return ok;
    }
    static string ExeOf(uint pid) {
      IntPtr h = OpenProcess(0x1000, false, pid);
      if (h == IntPtr.Zero) return "";
      try { var sb = new StringBuilder(1024); int n = sb.Capacity; return QueryFullProcessImageName(h, 0, sb, ref n) ? sb.ToString() : ""; }
      finally { CloseHandle(h); }
    }
    delegate void Each(ISession s, IVolume v, string exe);
    static void Sessions(Each f) {
      IDev d; object o; ISessionList list; int n;
      if (((IDevEnum)(new DevEnum())).GetDefaultAudioEndpoint(0, 1, out d) != 0 || d == null) return;
      Guid iid = typeof(ISessions).GUID;
      if (d.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) return;
      if (((ISessions)o).GetSessionEnumerator(out list) != 0 || list.GetCount(out n) != 0) return;
      for (int i = 0; i < n; i++) {
        object so; uint pid; int state;
        if (list.GetSession(i, out so) != 0) continue;
        var s = so as ISession; var v = so as IVolume;
        if (s == null || v == null || s.IsSystemSoundsSession() == 0 || s.GetProcessId(out pid) < 0 || pid == 0) continue;
        if (s.GetState(out state) != 0 || state == 2) continue;
        string exe = ExeOf(pid);
        if (exe != "") f(s, v, exe);
      }
    }
    // One line per app: its program, its name, how loud (0 to 1), muted, making sound now
    public static string Apps() {
      var seen = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
      var order = new List<string>();
      Sessions(delegate (ISession s, IVolume v, string exe) {
        float level; bool muted; int state;
        v.GetMasterVolume(out level); v.GetMute(out muted); s.GetState(out state);
        if (seen.ContainsKey(exe)) { if (state == 1) seen[exe][4] = "1"; return; }
        string name = "";
        try { name = FileVersionInfo.GetVersionInfo(exe).FileDescription; } catch (Exception) { }
        if (string.IsNullOrWhiteSpace(name)) name = System.IO.Path.GetFileNameWithoutExtension(exe);
        seen[exe] = new[] { exe, Clean(name), level.ToString(CultureInfo.InvariantCulture), muted ? "1" : "0", state == 1 ? "1" : "0" };
        order.Add(exe);
      });
      var lines = new List<string>();
      foreach (var e in order) lines.Add(string.Join("\t", seen[e]));
      return string.Join("\n", lines.ToArray());
    }
    public static int SetApp(string exe, float level, int mute) {
      int n = 0; Guid ctx = Guid.Empty;
      Sessions(delegate (ISession s, IVolume v, string x) {
        if (!string.Equals(x, exe, StringComparison.OrdinalIgnoreCase)) return;
        if (level >= 0) v.SetMasterVolume(level, ref ctx);
        if (mute >= 0) v.SetMute(mute == 1, ref ctx);
        n++;
      });
      return n;
    }
  }
}
