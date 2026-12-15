// The island's notifications on the Windows build machine: Gel's notification reader (with
// Electron's own SQLite) must see a real notification Windows shows, with its text, and must
// not replay ones from before it started. Run with ELECTRON_RUN_AS_NODE=1 and Gel's Electron.
const { execFileSync } = require('child_process');
const { createNotes } = require('../../desktop/notes');

const marker = `Island test ${Date.now()}`;
const got = [];
const logs = [];
const notes = createNotes({ onNew: n => got.push(n), log: m => logs.push(m) });
const problems = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function toast(text) {
  const ps = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text>Gel</text><text>${text}</text></binding></visual></toast>')
$id = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($xml))`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 60000 });
}

(async () => {
  console.log(`node ${process.versions.node}, electron ${process.versions.electron}`);
  toast('From before Gel looked');
  await sleep(1500);
  notes.start();
  await sleep(1000);
  toast(marker);
  for (let i = 0; i < 40 && !got.some(n => n.body.includes(marker)); i++) await sleep(250);
  const mine = got.find(n => n.body.includes(marker));
  if (!mine) problems.push(`the notification never reached Gel (${logs.join(' / ') || 'nothing logged'})`);
  else {
    if (mine.title !== 'Gel') problems.push(`its title came out as "${mine.title}"`);
    if (!/powershell\.exe$/i.test(mine.app)) problems.push(`its app came out as "${mine.app}"`);
    if (Math.abs(Date.now() - mine.at) > 120000) problems.push(`its time came out as ${new Date(mine.at).toISOString()}`);
  }
  if (got.some(n => /From before/.test(n.body))) problems.push('a notification from before Gel looked was shown');
  const recent = notes.recent(5);
  if (!recent.some(n => n.body.includes(marker))) problems.push("the recent list didn't have it");
  if (!notes.apps().some(a => /powershell\.exe$/i.test(a))) problems.push("the list of apps didn't have PowerShell");
  notes.stop();
  const summary = JSON.stringify({ ok: !problems.length, problems, got: got.map(n => [n.id, n.app, n.title, n.body]) });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island notifications::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  process.exit(problems.length ? 1 : 0);
})();
