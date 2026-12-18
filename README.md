<p align="center">
  <img src="resources/icon.png" width="96" alt="Lokal icon" />
</p>

<h1 align="center">Lokal</h1>

<p align="center">
  Give every local dev server its own domain.<br />
  <code>https://web.acme.test</code> instead of <code>localhost:5173</code>, for every project at once.
</p>

<p align="center">
  <a href="docs/lokal-demo.mp4"><img src="docs/lokal-demo.gif" alt="Lokal demo: create a project, pick a running server, add an app, open it on its own domain" width="860" /></a>
  <br />
  <sub>▶ <a href="docs/lokal-demo.mp4">Watch the full demo with sound (50s, MP4)</a></sub>
</p>

---

Lokal is a desktop app for macOS, Windows and Linux. It runs one local proxy on ports 80 and 443 and
routes each domain to the dev server behind it, with trusted HTTPS, so your projects stop fighting
over `localhost` and port numbers.

Inspired by [portless](https://github.com/vercel-labs/portless).

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Run it from source](#run-it-from-source)
- [Build an app you can launch](#build-an-app-you-can-launch) ([macOS](#macos) · [Windows](#windows))
- [First run](#first-run)
- [Troubleshooting](#troubleshooting)
- [Commands](#commands)
- [Platform notes](#platform-notes)

## What it does

- **Projects and apps**: a project has a base domain, such as `acme.test`. Each app in it gets
  `{name}.acme.test` by default, or the project domain itself if you clear the subdomain, plus any
  extra domains you list. Change a project's domain and all its apps move with it.
- **Automatic ports**: leave an app's port empty and Lokal picks a free one between 4000 and 4999. It
  keeps that port so the URL always points at the same server, and only picks another if something
  else has taken it when the app starts.
- **Pick a running server**: the **New app** form lists dev servers already running on your machine.
  Pick one and Lokal fills in its port, folder and name, and forwards the domain to it.
- **One proxy for all domains**: a reverse proxy on ports 80 and 443 routes each request by its
  `Host` to the app's port. It speaks HTTPS with HTTP/2 and passes WebSockets through, so hot reload
  keeps working. It only accepts connections from your own machine.
- **Trusted HTTPS**: Lokal creates a local certificate authority and issues a certificate for each
  domain. Click **Trust certificate** once and browsers accept `https://` on all your domains.
- **Hosts file**: Lokal adds your domains to the hosts file in a block it manages, so they resolve to
  your machine. Your system asks for permission when it changes.
- **Dev servers**: start, stop and restart them from the window or the menu bar / tray, with live
  logs. Lokal sets `PORT`, replaces `{port}` in the command, and lets Vite accept the domain.
- **Readable logs**: lines that state a level (`[DEBUG]`, `INFO:`, `WARNING`, `[ERROR]`, pino and
  Python logging formats, …) are colored by it: debug and trace dimmed, warnings amber, errors red.
- **Search the output**: press `⌘F` (`Ctrl+F` on Windows) in an app's output to highlight every match,
  step through them with `Enter` / `Shift+Enter`, match case, or show only the matching lines.
- **Forward-only apps**: leave the command empty to route a domain to a server you start yourself,
  such as Docker or a backend in another terminal.
- **Folder detection**: choose a folder and Lokal detects the package manager and framework
  (Next.js, Vite, Astro, Nuxt, Angular, Django, Laravel, Rails and others) and suggests the start
  command with the right port flag.

## Requirements

| | macOS | Windows |
|---|---|---|
| OS | macOS 12 or newer, Apple Silicon or Intel | Windows 10 or 11, x64 or ARM64 |
| [Node.js](https://nodejs.org) 22+ | `brew install node` or the installer from nodejs.org | `winget install OpenJS.NodeJS.LTS` or the installer from nodejs.org |
| [Git](https://git-scm.com) | `xcode-select --install` | `winget install Git.Git` |
| Ports 80 and 443 | Must be free (see [Troubleshooting](#troubleshooting)) | Must be free (see [Troubleshooting](#troubleshooting)) |

Check your setup with `node -v` (it should print `v22` or higher) and `git --version`.

## Run it from source

The same steps work in Terminal on macOS and in PowerShell on Windows:

```bash
git clone https://github.com/rub1cc/lokal.git
cd lokal
npm install
npm run dev
```

`npm run dev` opens Lokal with hot reload. Changes to the window's code show up immediately; changes
to the main process restart the app. Quit with **Quit** in the menu bar (macOS) or tray (Windows)
icon, or press `Ctrl+C` in the terminal.

Then follow [First run](#first-run).

## Build an app you can launch

Running from source is handy while you change Lokal. To use it every day, build a real app and
launch it like any other. Build on the OS you want the app for: macOS builds on a Mac, Windows builds
on Windows.

The app and `npm run dev` share the same settings, projects and certificate. Only one copy runs at a
time, so quit the dev copy before opening the app (otherwise opening the app just brings the dev
window forward).

### macOS

```bash
npm run app:mac
```

This takes about a minute and creates `dist/mac-arm64/Lokal.app` (`dist/mac/Lokal.app` on an Intel
Mac). Install and open it:

```bash
cp -R dist/mac-*/Lokal.app /Applications/
open /Applications/Lokal.app
```

Lokal now appears in Launchpad, Spotlight and the Dock like any other app, with its menu bar icon.

- **Start at login:** System Settings → General → Login Items → **+** → Lokal.
- **Update:** pull the latest code, run `npm run app:mac` again and replace the copy in
  `/Applications`.
- **Signing:** the app is signed only locally ("ad-hoc"), not with an Apple Developer ID. A copy you
  built yourself opens normally. If you send it to another Mac, macOS blocks it the first time: open it
  with right-click → **Open** → **Open**, or run `xattr -dr com.apple.quarantine /Applications/Lokal.app`.
- **Installer instead:** `npm run dist:mac` builds `.dmg` files for Apple Silicon and Intel in `dist/`,
  which is easier to hand to someone else.

### Windows

In PowerShell, from the `lokal` folder:

```powershell
npm run dist:win
```

This creates an installer, `dist\Lokal Setup 0.1.0.exe`, that works on x64 and ARM64. Double-click
it, choose where to install, and Lokal is added to the Start menu and the desktop. Launch it from
the Start menu like any other app; its icon sits in the tray (click **^** next to the clock if it's
hidden).

- **SmartScreen:** the installer isn't code-signed, so Windows may say *"Windows protected your PC"*.
  Click **More info** → **Run anyway**.
- **Start at login:** press `Win+R`, type `shell:startup`, and put a shortcut to Lokal in that folder.
- **Update:** pull the latest code, run `npm run dist:win` again and run the new installer.
- **Uninstall:** Settings → Apps → Lokal → Uninstall. Remove the certificate first (see
  [Removing the certificate](#removing-the-certificate)).
- **No installer:** `npm run app:win` builds a portable copy instead. Run
  `dist\win-unpacked\Lokal.exe` directly.

### Linux

`npm run dist:linux` builds an AppImage and a `.deb` in `dist/`. See the Linux column in
[Platform notes](#platform-notes) for ports 80/443.

## First run

1. **Trust the certificate.** Click **Trust certificate** in the banner. macOS asks for your password;
   Windows shows a security warning asking whether to install the certificate: click **Yes**. Browsers
   then accept `https://` on your domains. Restart the browser if it was open.
2. **Create a project.** Click **Add your first project**, give it a name such as `acme`, and Lokal
   suggests the domain `acme.test`.
3. **Add an app.** Pick a dev server from **Running on this machine**, or choose a folder and let
   Lokal detect the start command. Leave the port empty for an automatic one.
4. **Allow the hosts file change.** When you save, Lokal adds the domains to your hosts file. macOS
   asks for your password; Windows shows a User Account Control prompt.
5. **Open it.** Start the app if Lokal manages it, then click **Open** or visit
   `https://web.acme.test` in your browser.

## Troubleshooting

**"Ports 80 and 443 are in use".** Another program is listening on them, and Lokal falls back to
8080/8443 (URLs then need the port). Find it, stop it, and click **Retry** in Lokal.

- macOS: `sudo lsof -nP -iTCP:80 -iTCP:443 -sTCP:LISTEN`. Common culprits: another local proxy such as
  portless (`sudo portless proxy stop`), nginx, Caddy, Valet or Herd, or Docker publishing those ports.
- Windows: `netstat -ano | findstr ":80 :443"`, then look the PID up in Task Manager → Details. Common
  culprits: IIS / *World Wide Web Publishing Service* (stop it in `services.msc`), Skype, or Docker.
  PID 4 (System) usually means IIS or another HTTP.sys service.

**The browser says the certificate isn't trusted.** Click **Trust certificate** again, then quit and
reopen the browser; Chrome caches certificate errors per session. Firefox keeps its own list: see
[Platform notes](#platform-notes).

**The domain doesn't load at all.** Open **Settings** and check that **Hosts file** says *Up to date*;
if not, click **Update now**. Make sure the app shows **Running** or **Forwarding**. A VPN or a custom DNS
tool can bypass the hosts file.

**`npm install` fails.** Check `node -v` is 22 or newer. On Windows, run PowerShell as a normal user,
not as administrator, from a folder you own.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Run Lokal from source with hot reload |
| `npm run app:mac` | Build `Lokal.app` for this Mac in `dist/` |
| `npm run app:win` | Build a portable `Lokal.exe` in `dist\win-unpacked\` |
| `npm run dist:mac` | Build `.dmg` installers (Apple Silicon + Intel) |
| `npm run dist:win` | Build the Windows installer (x64 + ARM64) |
| `npm run dist:linux` | Build an AppImage and a `.deb` |
| `npm test` | Unit tests and end-to-end proxy tests (HTTPS, HTTP/2, WebSocket, errors) |
| `npm run typecheck` | Type-check the main process and the UI |
| `npm run demo` | Record the demo video (macOS, needs [ffmpeg](https://ffmpeg.org)); see below |

### Demo video

`npm run demo` builds the app and records the demo above with a sample project
(`demo/sample/acme`). It never touches your own setup: it uses its own settings folder, its own proxy
ports (444/81, shown as 443/80) and resolves `*.acme.test` internally instead of editing your hosts
file. A few windows appear for about a minute while it records. The result is
`demo/out/lokal-demo.mp4`; copy it to `docs/` to update the README.

The voiceover, music and sound effects were generated with ElevenLabs and are expected in
`demo/out/audio/` (`vo1.wav` … `vo7.wav`, `music.mp3`, `click.mp3`, `whoosh.mp3`, `chime.mp3`).

## Platform notes

| | macOS | Windows | Linux |
|---|---|---|---|
| Ports 80/443 | Work without admin rights | Work without admin rights | Blocked by default. **Allow ports 80/443** sets `net.ipv4.ip_unprivileged_port_start=80`; otherwise Lokal falls back to 8080/8443 |
| Trust the certificate | Login keychain (password prompt) | Current-user Root store (confirmation dialog) | System bundle via `update-ca-certificates` / `update-ca-trust`, plus Chrome's NSS database |
| Hosts file | `/etc/hosts`, then flushes the DNS cache | `C:\Windows\System32\drivers\etc\hosts`, then `ipconfig /flushdns` (UAC prompt) | `/etc/hosts` (pkexec/sudo prompt) |
| Settings folder | `~/Library/Application Support/Lokal` | `%APPDATA%\Lokal` | `~/.config/Lokal` |

Firefox uses its own certificate store. Import `ca.pem` from the settings folder's `certs` folder
(Firefox Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import), or
set `security.enterprise_roots.enabled` to `true` in `about:config`.

## Removing the certificate

Open **Settings → Certificate → Remove certificate**. Lokal then:

1. Removes the Lokal CA, and any older one it replaced, from the OS trust store. On macOS this clears the
   trust setting and deletes the keychain item, on Windows it deletes the item from the current-user Root
   store, and on Linux it deletes the anchor file, rebuilds the bundle, and removes the NSS entry.
2. Checks that the CA is no longer trusted.
3. Deletes the CA private key and every issued certificate, then creates a new CA that nothing trusts.

Do this before you uninstall Lokal. Uninstalling the app doesn't remove a CA from your trust store.

## Choosing domains

- `.test` is reserved for exactly this use, so it's the safest choice. `.localhost` works as well.
- Public TLDs such as `acme.com` work, but while Lokal routes one, **the real site is unreachable from
  your machine**. The editor warns you when you pick one.
- Avoid `.local`, which mDNS/Bonjour uses and which makes lookups slow on macOS.
- `.dev` and `.app` are HSTS-preloaded, so they need HTTPS to stay on (the default).

## Security

- The proxy listens on loopback only, so other machines on your network cannot reach it.
- The CA private key is stored with `0600` permissions in the app's data folder. Anyone who can read it
  could issue certificates your machine trusts, the same trade-off as mkcert and portless. Lokal only
  issues certificates for domains you have routed.
- Data folder: `~/Library/Application Support/Lokal` (macOS), `%APPDATA%\Lokal` (Windows),
  `~/.config/Lokal` (Linux).

## Layout

```
src/main/        Electron main process
  controller.ts  app state, routing table, project and app lifecycle
  store.ts       config.json (migrates the 0.1 flat list into projects)
  proxy.ts       HTTP + HTTPS/HTTP2 reverse proxy, SNI, WebSocket passthrough
  certs.ts       local CA + per-domain leaf certificates (node-forge)
  trust.ts       OS trust store integration
  hosts.ts       hosts file managed block (elevated write)
  processes.ts   dev server processes, logs, readiness
  shell-env.ts   login-shell PATH so npm/pnpm/nvm work when launched from Finder
  ports.ts       listening-port scan, automatic port picking
  detect.ts      framework / package manager detection
src/preload/     contextBridge API (sandboxed renderer)
src/renderer/    React UI
src/shared/      types, domain validation and project/app model shared by both sides
scripts/         icon generator
test/            vitest unit + proxy integration tests
demo/            demo video: sample project, recorder (record.cjs), composer (compose.mjs)
```
