// The Windows key, pressed by itself, opens Gel's own menu instead of Start. Shortcuts that use it
// (Win+D, Win+L, Win+Shift+S...) work as always, because the key itself still goes to Windows: only
// when it comes up again with nothing else pressed does Gel press Ctrl+Alt+F24 (or another free one),
// which Gel's main process listens for. Not Win+F24: Windows only passes a shortcut with the Windows
// key on to a program that is already in front. It ends with the helper, so the key is Windows'
// own again the moment Gel goes. Which keys are pressed is never kept or sent. C# 5, plain ASCII.
using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace GelGlass {
  public static class WinKey {
    // What Gel's own key presses carry (helper.ps1), so its Start button still opens Start
    public const int MARK = 0x47454C;
    delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct KEY { public uint vk, scan, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; public uint p; }
    // (the size of the biggest kind of input, a mouse one, on 64-bit Windows)
    [StructLayout(LayoutKind.Explicit, Size = 40)] struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public ushort vk; [FieldOffset(10)] public ushort scan; [FieldOffset(12)] public uint flags; [FieldOffset(16)] public uint time; [FieldOffset(24)] public UIntPtr extra; }
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] list, int size);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint a, uint b);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
    [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr h, IntPtr id, uint ms, IntPtr fn);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint m, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string n);

    static readonly object gate = new object();
    static readonly HookProc proc = Seen; // (kept, or it would be tidied away while Windows uses it)
    static Thread thread;
    static uint threadId;
    static IntPtr hook;
    static bool alone;
    // F24, or whichever Gel's main process got (main.js); 0 leaves that key to Windows
    public static ushort Middle = 0x87;
    // The same for Win+I, which opens Gel's settings instead of Windows' own
    public static ushort Settings = 0;
    static bool held; // I is still down: repeats don't count

    public static bool Set(bool on) {
      lock (gate) {
        if (on == (thread != null && thread.IsAlive && hook != IntPtr.Zero)) return on;
        if (thread != null) { PostThreadMessage(threadId, 0x0012, IntPtr.Zero, IntPtr.Zero); thread.Join(3000); thread = null; }
        if (!on) return false;
        var up = new ManualResetEvent(false);
        thread = new Thread(() => Run(up));
        thread.IsBackground = true;
        thread.Priority = ThreadPriority.Highest; // every key press waits for this
        thread.Start();
        up.WaitOne(3000);
        return hook != IntPtr.Zero;
      }
    }
    static void Run(ManualResetEvent up) {
      try {
        threadId = GetCurrentThreadId();
        hook = SetWindowsHookEx(13, proc, GetModuleHandle(null), 0);
        up.Set();
        if (hook == IntPtr.Zero) return;
        // Windows quietly drops a hook that was ever too slow: a fresh one each minute
        SetTimer(IntPtr.Zero, IntPtr.Zero, 60000, IntPtr.Zero);
        MSG m;
        while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) {
          if (m.m == 0x0113 && !alone) { var next = SetWindowsHookEx(13, proc, GetModuleHandle(null), 0); if (next != IntPtr.Zero) { UnhookWindowsHookEx(hook); hook = next; } }
          else DispatchMessage(ref m);
        }
      } catch (Exception) { } finally {
        if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
        hook = IntPtr.Zero; alone = held = false;
        up.Set();
      }
    }
    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
    static IntPtr Seen(int code, IntPtr w, IntPtr l) {
      if (code == 0) {
        var k = (KEY)Marshal.PtrToStructure(l, typeof(KEY));
        bool up = (k.flags & 0x80) != 0, win = k.vk == 0x5B || k.vk == 0x5C;
        if (k.extra != new UIntPtr((uint)MARK)) {
          if (k.vk == 0x49 && up && held) { held = false; return new IntPtr(1); }
          if (k.vk == 0x49 && !up && Settings != 0 && (Down(0x5B) || Down(0x5C)) && !Down(0x10) && !Down(0x11) && !Down(0x12)) {
            alone = false;
            if (held) return new IntPtr(1);
            if (Tell(Settings, (ushort)(Down(0x5B) ? 0x5B : 0x5C), true)) { held = true; return new IntPtr(1); }
          }
          if (!win) { if (!up) alone = false; }
          // (held down it repeats; only the first counts)
          else if (!up) { if (!Down((int)k.vk)) alone = !Down(0x10) && !Down(0x11) && !Down(0x12); }
          else if (alone && Middle != 0) {
            alone = false;
            if (Tell(Middle, (ushort)k.vk, false)) return new IntPtr(1);
          }
        } else if (!win && !up) alone = false;
      }
      return CallNextHookEx(IntPtr.Zero, code, w, l);
    }
    // Ctrl+Alt+the key, with the Windows key let go first (Ctrl is down by then, which keeps Start
    // shut). Still held for the next shortcut, it goes down again, with a key that means nothing
    // after it so Start stays shut when it comes up.
    static bool Tell(ushort key, ushort win, bool again) {
      var list = new System.Collections.Generic.List<INPUT> { Press(0xA2, 0), Press(win, 3), Press(0xA4, 0), Press(key, 0), Press(key, 2), Press(0xA4, 2), Press(0xA2, 2) };
      if (again) { list.Add(Press(win, 1)); list.Add(Press(0xE8, 0)); list.Add(Press(0xE8, 2)); }
      return SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT))) == list.Count;
    }
    static INPUT Press(ushort vk, uint flags) { var i = new INPUT(); i.type = 1; i.vk = vk; i.flags = flags; i.extra = new UIntPtr((uint)MARK); return i; }
  }
}
