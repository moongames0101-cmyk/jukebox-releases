// Window previews on the Windows build machine: Electron's window capture has to give a picture
// of an app window under an id Gel can match to the window's handle ("window:<handle>:..."),
// since that's how the island's dock knows which picture is which window. Run with Electron.
const { app, BrowserWindow, desktopCapturer } = require('electron');

const problems = [];
const notes = [];
const note = line => { notes.push(line); console.log(line); };
function finish() {
  const summary = JSON.stringify({ ok: !problems.length, problems, notes });
  console.log(`::${problems.length ? 'error' : 'notice'} title=Island window previews::${summary.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
  app.exit(problems.length ? 1 : 0);
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ width: 640, height: 400, x: 120, y: 120, title: 'Gel preview check', backgroundColor: '#3366cc', show: true });
    await win.loadURL('data:text/html,<body style="margin:0;background:%233366cc"><h1 style="color:white;font:64px sans-serif;padding:40px">Gel</h1></body>');
    win.setTitle('Gel preview check');
    await new Promise(r => setTimeout(r, 1500));
    const buf = win.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: false });
    note(`window ${hwnd}; sources: ${sources.map(s => `${s.id} "${s.name}"`).slice(0, 12).join(', ')}`);
    const mine = sources.find(s => new RegExp(`^window:${hwnd}:`).test(s.id));
    if (!mine) problems.push(`no picture under "window:${hwnd}:" (Gel matches pictures to windows that way)`);
    else if (mine.thumbnail.isEmpty()) problems.push('the picture of the window was empty');
    else {
      const size = mine.thumbnail.getSize();
      const px = mine.thumbnail.toBitmap();
      // Somewhere in the middle should be the blue (BGRA)
      const i = (Math.floor(size.height / 2) * size.width + Math.floor(size.width / 2)) * 4;
      note(`picture ${size.width}x${size.height}, middle BGRA ${px[i]},${px[i + 1]},${px[i + 2]},${px[i + 3]}`);
      if (!(px[i] > 150 && px[i + 2] < 120)) notes.push('the middle of the picture is not the blue page (it may be covered on the build machine)');
    }
  } catch (err) {
    problems.push(`the check itself failed: ${err.message}`);
  }
  finish();
});
setTimeout(() => { problems.push('timed out'); finish(); }, 60000);
