// A stand-in for Discord on the Windows build machine, for the island reply check. Its title
// shows the open chat like Discord's; Ctrl+K opens a "quick switcher" that takes typed text and
// Enter; Enter in the message box "sends" (writes the chat and the text to a log).
using System;
using System.IO;
using System.Text;
using System.Windows.Forms;

public class FakeDiscord : Form {
  readonly TextBox box = new TextBox();
  readonly string log;
  bool switching;
  string query = "";

  public FakeDiscord(string logPath) {
    log = logPath;
    Text = "Discord | #random | Pixel Pals - Discord";
    Width = 520; Height = 220;
    StartPosition = FormStartPosition.CenterScreen;
    box.Dock = DockStyle.Bottom;
    Controls.Add(box);
    box.KeyPress += (s, e) => { if (switching) { query += e.KeyChar; e.Handled = true; } };
    Shown += (s, e) => { Activate(); box.Focus(); };
  }

  void Note(string line) { File.AppendAllText(log, line + "\n", new UTF8Encoding(false)); }

  protected override bool ProcessCmdKey(ref Message msg, Keys keyData) {
    if (keyData == (Keys.Control | Keys.K)) { switching = true; query = ""; return true; }
    if (keyData == Keys.Enter) {
      if (switching) {
        switching = false;
        if (query == "#general") Text = "Discord | #general | Pixel Pals - Discord";
        else if (query == "@Sam") Text = "Discord | @Sam - Discord";
        else Text = "Discord | #wrong | Other Place - Discord";
        Note("switched\t" + query);
      } else {
        Note("sent\t" + Text + "\t" + box.Text);
        box.Text = "";
      }
      return true;
    }
    return base.ProcessCmdKey(ref msg, keyData);
  }

  [STAThread]
  public static void Main(string[] args) {
    Application.EnableVisualStyles();
    Application.Run(new FakeDiscord(args[0]));
  }
}
