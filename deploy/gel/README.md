# Moving Gel to the TrueNAS

Everything for Gel moves off GitHub: its code, its builds, its downloads and its updates. They'll be at
**https://git.djspringy.co.uk**, run by [Gitea](https://about.gitea.com) on the TrueNAS.

Nothing changes for anyone using Gel until step 6. Until then GitHub keeps working as it does now.

**What it needs**

- TrueNAS 24.10 or newer with Apps set up, and about 20 GB free for Gitea
- A Windows 11 virtual machine for the builds (step 4): 4 processor cores, 8 GB of memory, 100 GB of disk
- Both left switched on. When the TrueNAS is off, Gel still works but can't be downloaded or updated.

## 1. Cloudflare

1. Open **Zero Trust > Networks > Tunnels** and create a **Cloudflared** tunnel called `gel`. Don't reuse VYRO's.
2. Copy the long text after `--token` in the command it shows. Keep it private.
3. Add a **public hostname**: subdomain `git`, domain `djspringy.co.uk`, type **HTTP**, URL `gitea:3000`.

## 2. TrueNAS

1. In **Datasets**, add a dataset called `gel` using the **Apps** preset.
2. Go to **Apps > Discover Apps**, click **⋮** next to **Custom App**, and choose **Install via YAML**.
3. Name it `gel`, paste in all of `gitea-truenas.yaml`, change `tank` to your pool's name and paste the tunnel's token.
4. **Save**, and wait for **Running**.
5. Make your account: click the app, open the **gitea** container's shell, and run this with your own name and email:

   ```sh
   su git -c "gitea admin user create --admin --username YOURNAME --email YOU@EXAMPLE.COM --random-password"
   ```

   It prints a password. Sign in at https://git.djspringy.co.uk and change it, then turn on two-factor sign-in.

## 3. The code

1. In Gitea, click **+ > New organisation** and call it `djspringy`. Leave it public.
2. Click **+ > New migration > Git**, and paste `https://github.com/moongames0101-cmyk/jukebox-releases.git`.
   Owner `djspringy`, name `gel`. Leave **mirror** and **private** off: Gel's updates need it public, as it is on GitHub now.
3. In the repository's **Settings > Actions > Variables**, add `GEL_SERVER_AT_HOME` with the TrueNAS's address
   at home, such as `http://192.168.1.50:30300`. Cloudflare's free plan turns away uploads over 100 MB, and Gel is about 130 MB.

## 4. The build PC

Use a virtual machine only for this. Gel's checks hide its taskbar, move its mouse and install Gel over and over,
so never use a PC somebody works or plays on.

1. In TrueNAS, make a Windows 11 virtual machine and install Windows in it. Keep a normal account signed in
   automatically, with sleep and the screen lock off: the checks need a real desktop.
2. Install [Node.js 22](https://nodejs.org), [Git for Windows](https://git-scm.com) and
   [PowerShell 7](https://github.com/PowerShell/PowerShell/releases). In Git's setup, choose
   **Use Git and optional Unix tools from the Command Prompt**.
3. Make a folder `C:\gitea-runner`. Get `gitea-runner-…-windows-amd64.exe` from
   [Gitea's runner page](https://gitea.com/gitea/runner/releases), and save it there as `gitea-runner.exe`.
4. In Gitea, open the `gel` repository's **Settings > Actions > Runners > Create new runner** and copy the token.
   Then, in PowerShell in that folder:

   ```powershell
   .\gitea-runner.exe config init
   .\gitea-runner.exe register --instance https://git.djspringy.co.uk --token THE-TOKEN --labels gel-windows:host
   ```

5. Start it at sign-in, not as a service (a service has no desktop):

   ```powershell
   schtasks /create /tn "Gel builds" /sc onlogon /rl highest /tr "cmd /c cd /d C:\gitea-runner && gitea-runner.exe daemon --config config.yaml"
   ```

6. Restart the virtual machine. The runner should show as **Idle** in Gitea.

## 5. Try it

In the repository's **Actions**, run **Gel (Windows app)**. It takes about an hour. When it's done, this should download Gel:
https://git.djspringy.co.uk/djspringy/gel/releases/download/gel/Gel-Setup.exe

## 6. Switch everyone over

Every Gel out there looks for updates on GitHub, so GitHub has to give them one last version: the one that
looks at git.djspringy.co.uk from then on. Only do this once step 5 works.

1. Publish the `move-to-truenas` branch from GitHub's `main` one last time.
2. Leave that release on GitHub. A PC that's been off for months still needs it to find its way here.
3. From then on, change the code only on git.djspringy.co.uk.

New versions are 1.4.x. GitHub's were 1.3.x, so a PC never sees the new home's version as older.

## Good to know

- **Backups.** The code, builds and updates now live only on the TrueNAS. Snapshot the `gel` dataset, and copy it somewhere else.
- **Cloudflare.** Its free plan isn't meant for lots of large downloads, and it may limit a site that serves many.
  Watch for emails from Cloudflare. If that happens, the installer needs hosting somewhere else.
- **Still from GitHub.** Builds download Spicetify and TranslucentTB from their makers' GitHub pages, and the
  build steps `actions/checkout` and `actions/setup-node`. Those belong to other people and can't move.
- **The jukebox and VYBE Control** share this code but keep building and updating from GitHub. Don't delete it there.
