# Gel on the TrueNAS

Gel works the same way as VYRO: the code is on your PC, and **Build Gel** builds it and puts it in the
`gel_app` folder on the TrueNAS. The TrueNAS hands it out at **https://gel.djspringy.co.uk**.

- **A new version:** open `Build Gel.bat` in the Gel code folder and type YES. The number goes up by itself.
  People with early updates get it at once, everyone else a day later. The PC needs [Node.js](https://nodejs.org).
- **On the TrueNAS:** the dataset `gel_app` (shared like `vyro_app`) and the app `gel` (`gel-folder.yaml`).
- **On Cloudflare:** the `home-server` tunnel sends `gel.djspringy.co.uk` to `http://192.168.4.60:30300`.
- **The code** of each version is kept in `gel_app\code`. Copy `gel_app` somewhere else now and then.

## Switching everyone over

Every Gel out there still looks for updates on GitHub, so GitHub has to give them one last version: the one
that looks at gel.djspringy.co.uk from then on. Publish this branch from `main` once, after the TrueNAS has a
version to give. Leave that release on GitHub: a PC that's been off for months still needs it.

The TrueNAS's versions are 1.4.x and GitHub's were 1.3.x, so they always count as newer.

## Good to know

- "Build Gel" runs Gel's normal tests, not the ones that take over the screen and mouse. Those are in `gel/test/windows`.
- Builds still download Spicetify and TranslucentTB from their makers' GitHub pages.
- Cloudflare's free plan isn't meant for lots of large downloads. Watch for emails from them.
- The jukebox and VYBE Control share the GitHub repository and still use it. Don't delete it.
