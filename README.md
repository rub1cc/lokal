# Lokal

A desktop app for running local dev servers on real-looking domains, so you can use
`https://project1.com` and `https://project2.test` instead of `localhost:3000` and `localhost:5173`.

Inspired by [portless](https://github.com/vercel-labs/portless).

## What it does

- **Projects and apps**: a project has a base domain, such as `project1.com`. Each app in it gets
  `{name}.project1.com` by default, or the project domain itself if you clear the subdomain, plus any
  extra domains you list. Change a project's domain and all its apps move with it.
- **Automatic ports**: leave an app's port empty and Lokal picks a free one between 4000 and 4999. It
  keeps that port so the URL always points at the same server, and only picks another if something
  else has taken it when the app starts.
- **One proxy for all domains**: a reverse proxy on `127.0.0.1:80/443` (and `::1`) routes each request
  by its `Host` to the app's port. It speaks HTTPS with HTTP/2 and passes WebSockets through, so
  HMR keeps working.
- **Trusted HTTPS**: Lokal creates a local certificate authority and issues a certificate for each
  routed domain when it is first requested (SNI). Click **Trust certificate** once to add the CA to
  your OS trust store.
- **Hosts file**: domains are written to a managed `# lokal-start … # lokal-end` block in
  `/etc/hosts` (or the Windows equivalent). Your OS asks for your password when it changes.
- **Dev servers**: start, stop and restart them from the app or the tray, with live logs. Lokal sets
  `PORT`, replaces `{port}` in the command, and allows the domains in Vite through
  `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`.
- **Forward-only apps**: leave the command empty to route a domain to a server you start
  yourself, such as Docker or a backend in another terminal.
- **Running servers**: lists local ports with a dev server listening on them. The **New app** form
  shows them too: pick one and Lokal fills in its port, folder and name, and forwards to it.
- **Folder detection**: when you choose a folder, Lokal reads the package manager and framework
  (Next.js, Vite, Astro, Nuxt, Angular, Django, Laravel, Rails and others) and suggests the start
  command with the right port flag.

## Develop

Requires Node.js 22+.

```bash
npm install
npm run dev        # Electron with hot reload
npm test           # unit tests + end-to-end proxy tests (HTTPS, HTTP/2, WebSocket, errors)
npm run typecheck
```

## Build installers

```bash
npm run dist:mac     # .dmg (arm64 + x64)
npm run dist:win     # NSIS installer (x64 + arm64)
npm run dist:linux   # AppImage + .deb
```

Build each platform on that OS (or in CI) for reliable results. The macOS build is unsigned until you
configure a Developer ID certificate. See [electron-builder code signing](https://electron.build/code-signing).

## Platform notes

| | macOS | Windows | Linux |
|---|---|---|---|
| Ports 80/443 | Works without root | Works | Blocked by default. **Allow ports 80/443** sets `net.ipv4.ip_unprivileged_port_start=80`; otherwise Lokal falls back to 8080/8443 |
| Trust CA | Login keychain (password prompt) | Current-user Root store (confirmation dialog) | System bundle via `update-ca-certificates` / `update-ca-trust` + Chrome's NSS DB |
| Hosts file | `/etc/hosts` + DNS cache flush | `System32\drivers\etc\hosts` + `ipconfig /flushdns` (UAC) | `/etc/hosts` (pkexec/sudo prompt) |

Firefox uses its own certificate store. Import `ca.pem` there (Settings → Certificate → Show files), or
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
- Public TLDs such as `project1.com` work, but while Lokal routes one, **the real site is unreachable from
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
```
