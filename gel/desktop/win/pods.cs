// AirPods say how full they are in short Bluetooth messages to everything nearby. This listens for
// those while Gel asks, and keeps the closest one's; Gel reads it (desktop/pods.js). Nothing is
// sent and nothing is paired. Compiled by desktop/glass.ps1 when first needed (C# 5, plain ASCII).
using System;
using System.Text;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Storage.Streams;

namespace GelGlass {
  public static class Pods {
    static BluetoothLEAdvertisementWatcher watcher;
    static readonly object gate = new object();
    static string best = "";
    static int bestAt, bestSignal = -999;
    public static string Start() {
      lock (gate) {
        best = ""; bestSignal = -999;
        if (watcher == null) {
          watcher = new BluetoothLEAdvertisementWatcher();
          watcher.Received += Heard;
        }
        watcher.Start();
        return watcher.Status.ToString();
      }
    }
    public static void Stop() { lock (gate) { if (watcher != null) { try { watcher.Stop(); } catch (Exception) { } } } }
    static void Heard(BluetoothLEAdvertisementWatcher w, BluetoothLEAdvertisementReceivedEventArgs e) {
      try {
        foreach (var m in e.Advertisement.ManufacturerData) {
          if (m.CompanyId != 0x004C || m.Data.Length < 9) continue;
          var bytes = new byte[m.Data.Length];
          using (var r = DataReader.FromBuffer(m.Data)) r.ReadBytes(bytes);
          if (bytes[0] != 0x07) continue;
          var sb = new StringBuilder();
          foreach (var b in bytes) sb.Append(b.ToString("x2"));
          lock (gate) {
            int t = Environment.TickCount;
            if (e.RawSignalStrengthInDBm >= bestSignal - 4 || unchecked(t - bestAt) > 4000) { best = sb.ToString(); bestSignal = e.RawSignalStrengthInDBm; bestAt = t; }
          }
        }
      } catch (Exception) { }
    }
    // "message|signal|how old in ms", or "" when none has been heard
    public static string Last() { lock (gate) return best == "" ? "" : best + "|" + bestSignal + "|" + unchecked(Environment.TickCount - bestAt); }
  }
}
