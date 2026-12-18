// Records the Lokal demo video's frames by driving the real app (built into out/) with a sample
// project. Nothing touches your own Lokal setup: it uses its own data folder, its own proxy ports,
// its own sample servers, and a scripted in-app "browser" instead of your browser.
//
//   npm run build && ./node_modules/.bin/electron demo/record.cjs && node demo/compose.mjs
//
// Writes demo/out/frames/*.jpg and demo/out/timeline.json.
const { app, BrowserWindow, ipcMain, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "demo/out");
const FRAMES = path.join(OUT, "frames");
const DATA = path.join(OUT, "userdata");
const SAMPLE_SRC = path.join(ROOT, "demo/sample/acme");
const SAMPLE = "/tmp/acme"; // short path that reads well on screen
// Ports for this recording's proxy. The app is shown as if it had 443/80 (its normal ports), so
// the URLs on screen match what you get in real use; see `display` below.
const HTTPS_PORT = Number(process.env.DEMO_HTTPS_PORT || 444);
const HTTP_PORT = Number(process.env.DEMO_HTTP_PORT || 81);
const SIZE = { width: 1280, height: 720 }; // ×1.5 scale = 1920×1080 frames
const VO = JSON.parse(fs.readFileSync(path.join(OUT, "audio/vo-durations.json"), "utf8"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- isolated setup ----------

fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(
  path.join(DATA, "config.json"),
  JSON.stringify({
    version: 2,
    projects: [],
    apps: [],
    settings: { tls: true, httpPort: HTTP_PORT, httpsPort: HTTPS_PORT, redirectToHttps: true, autoSyncHosts: false, runInTray: false },
  })
);
fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });

if (fs.existsSync(SAMPLE) && !fs.existsSync(path.join(SAMPLE, ".lokal-demo"))) {
  throw new Error(`${SAMPLE} exists and is not the demo sample; move it away first`);
}
fs.rmSync(SAMPLE, { recursive: true, force: true });
fs.cpSync(SAMPLE_SRC, SAMPLE, { recursive: true });
fs.writeFileSync(path.join(SAMPLE, ".lokal-demo"), "");

app.setPath("userData", DATA);
app.commandLine.appendSwitch("force-device-scale-factor", "1.5");
// *.acme.test resolves without touching /etc/hosts.
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.acme.test 127.0.0.1, MAP acme.test 127.0.0.1");

function isFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once("error", () => resolve(false));
    // Same as the sample server: all addresses, so a wildcard listener elsewhere counts as taken.
    s.listen(port, () => s.close(() => resolve(true)));
  });
}

let webPort = 5173;
let webServer = null;

// ---------- what the app shows ----------

// Show the app as it looks on its normal ports with its certificate trusted, so the recording
// is not cluttered by setup banners that belong to this throwaway data folder.
function display(state) {
  if (!state || !state.proxy) return state;
  const map = (p, real, shown) => (p === real ? shown : p);
  return {
    ...state,
    proxy: { ...state.proxy, httpsPort: map(state.proxy.httpsPort, HTTPS_PORT, 443), httpPort: map(state.proxy.httpPort, HTTP_PORT, 80) },
    system: { ...state.system, caTrusted: true, hostsInSync: true, hostsMissing: [] },
  };
}

const originalHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, fn) =>
  originalHandle(channel, async (event, ...args) => {
    // Never open the real browser or Finder from the recording.
    if (channel === "shell:openUrl" || channel === "shell:openPath") return undefined;
    const result = await fn(event, ...args);
    if (channel === "state:get") return display(result);
    // Only the sample project's servers appear in "Running on this machine".
    if (channel === "ports:scan") return result.filter((p) => p.port === webPort);
    return result;
  });

app.on("web-contents-created", (_e, wc) => {
  const send = wc.send.bind(wc);
  wc.send = (channel, ...args) => send(channel, ...(channel === "state" ? [display(args[0])] : args));
});

// ---------- capture ----------

let target = null;
let recording = false;
let t0 = 0;
const frames = [];
const writes = [];
const events = { scenes: [], vo: [], click: [], whoosh: [], chime: [] };
const now = () => Date.now() - t0;

async function captureLoop() {
  let n = 0;
  while (recording) {
    const started = Date.now();
    try {
      const image = await target.webContents.capturePage();
      const file = path.join(FRAMES, `${String(n++).padStart(5, "0")}.jpg`);
      writes.push(fs.promises.writeFile(file, image.toJPEG(90)));
      frames.push({ file, t: started - t0, size: image.getSize() });
    } catch {
      // A window between hide and show has nothing to capture.
    }
    const spent = Date.now() - started;
    if (spent < 33) await sleep(33 - spent);
  }
}

// ---------- page helpers ----------

const CURSOR = `(() => {
  if (window.__demo) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const c = document.createElement("div");
  c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.2 1.5-3.4 6.1z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
    transform: "translate(760px, 430px)", filter: "drop-shadow(0 2px 6px rgba(0,0,0,.55))" });
  const ring = document.createElement("div");
  Object.assign(ring.style, { position: "fixed", left: "0", top: "0", width: "34px", height: "34px", marginLeft: "-12px", marginTop: "-12px",
    borderRadius: "50%", border: "2px solid rgba(255,255,255,.7)", zIndex: "2147483646", pointerEvents: "none", opacity: "0" });
  document.body.append(ring, c);
  let x = 760, y = 430;
  const find = (sel, text) => {
    const els = [...document.querySelectorAll(sel)];
    const el = text == null ? els[0] : els.find((e) => (e.textContent || "").includes(text) || e.title === text || e.getAttribute("aria-label") === text);
    if (!el) throw new Error("demo: nothing matches " + sel + " " + (text || ""));
    return el;
  };
  window.__demo = {
    async move(nx, ny, ms = 650) {
      c.style.transition = "transform " + ms + "ms cubic-bezier(.45,0,.2,1)";
      c.style.transform = "translate(" + nx + "px," + ny + "px)";
      x = nx; y = ny;
      await sleep(ms);
    },
    async to(sel, text, ms) {
      const r = find(sel, text).getBoundingClientRect();
      await this.move(r.left + Math.min(r.width / 2, 60) - 4, r.top + r.height / 2 - 4, ms);
    },
    async click(sel, text, ms) {
      await this.to(sel, text, ms);
      ring.style.transition = "none"; ring.style.opacity = "1"; ring.style.transform = "translate(" + x + "px," + y + "px) scale(.4)";
      requestAnimationFrame(() => { ring.style.transition = "transform .35s ease-out, opacity .35s ease-out"; ring.style.transform = "translate(" + x + "px," + y + "px) scale(1)"; ring.style.opacity = "0"; });
      await sleep(90);
      find(sel, text).click();
    },
    async type(sel, text, cps = 15) {
      const el = find(sel);
      el.focus();
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, "value").set;
      let value = "";
      for (const ch of text) {
        value += ch;
        set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(1000 / cps + Math.random() * 40);
      }
    },
    exists(sel, text) { try { find(sel, text); return true; } catch { return false; } },
  };
})()`;

const js = (win, code) => win.webContents.executeJavaScript(code);
const call = (win, fn, ...args) => js(win, `window.__demo.${fn}(${args.map((a) => JSON.stringify(a)).join(",")})`);

async function click(win, sel, text, ms) {
  await call(win, "click", sel, text ?? null, ms ?? 650);
  events.click.push(now());
}

async function waitFor(win, sel, text, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await call(win, "exists", sel, text ?? null)) return;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${sel} ${text ?? ""}`);
}

// Scenes last at least as long as their voiceover line (placed 0.25s after the scene starts,
// or wherever the scene calls voNow()).
async function scene(name, vo, body) {
  const start = now();
  events.scenes.push({ name, start });
  let voAt = start + 250;
  if (vo != null) events.vo[vo] = voAt;
  await body({
    voNow() {
      voAt = now();
      events.vo[vo] = voAt;
    },
  });
  if (vo != null) {
    const left = voAt + VO[vo] * 1000 + 500 - now();
    if (left > 0) await sleep(left);
  }
}

function show(win) {
  win.setBounds(appWin.getBounds());
  win.show();
  win.moveTop();
  for (const w of [appWin, cardsWin, browserWin]) if (w !== win && w.isVisible()) w.hide();
  target = win;
}

// ---------- the demo ----------

let appWin = null;
let cardsWin = null;
let browserWin = null;

function apiPort() {
  const config = JSON.parse(fs.readFileSync(path.join(DATA, "config.json"), "utf8"));
  return config.apps.find((a) => a.name === "api")?.port;
}

function hit(port, urlPath) {
  return new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port, path: urlPath }, (res) => res.resume().on("end", resolve)).on("error", resolve);
  });
}

async function run() {
  const base = { ...SIZE, show: false, frame: false, backgroundColor: "#0a0a0a", webPreferences: { backgroundThrottling: false } };
  cardsWin = new BrowserWindow(base);
  browserWin = new BrowserWindow(base);
  await Promise.all([cardsWin.loadFile(path.join(__dirname, "cards.html")), browserWin.loadFile(path.join(__dirname, "browser.html"))]);
  await js(appWin, CURSOR);
  await js(browserWin, CURSOR);
  await sleep(1500);

  show(cardsWin);
  await sleep(400);
  t0 = Date.now();
  recording = true;
  const loop = captureLoop();

  await scene("intro", 0, async () => {
    await js(cardsWin, "show('intro')");
  });

  await scene("logo", 1, async () => {
    events.whoosh.push(now());
    await js(cardsWin, "show('logo')");
  });

  await scene("create-project", 2, async () => {
    events.whoosh.push(now());
    show(appWin);
    await sleep(500);
    await click(appWin, ".welcome-actions .btn", "Add your first project", 800);
    await sleep(450);
    await call(appWin, "type", '.modal input[placeholder="acme"]', "acme", 9);
    await sleep(700);
    await click(appWin, ".modal .btn-primary", "Create project");
    await sleep(300);
  });

  await scene("pick-server", 3, async () => {
    await waitFor(appWin, ".server-option");
    await sleep(500);
    await click(appWin, ".server-option", ":", 900);
    await sleep(1300);
    await click(appWin, ".modal .btn-primary", "Create app");
    events.chime.push(now() + 250);
    await sleep(600);
  });

  await scene("add-api", 4, async ({ voNow }) => {
    await click(appWin, ".crumb", "acme");
    await sleep(350);
    await click(appWin, ".page-head .btn", "Add app");
    await sleep(400);
    voNow();
    await call(appWin, "to", '.modal input[placeholder="/path/to/app"]', null, 500);
    await call(appWin, "type", '.modal input[placeholder="/path/to/app"]', `${SAMPLE}/api`, 22);
    await call(appWin, "to", '.modal input[placeholder="web"]', null, 450);
    await call(appWin, "type", '.modal input[placeholder="web"]', "api", 10);
    await call(appWin, "to", '.modal input[type="number"]', null, 500);
    await sleep(600);
    await call(appWin, "to", '.modal input[placeholder="npm run dev"]', null, 450);
    await call(appWin, "type", '.modal input[placeholder="npm run dev"]', "npm run dev", 16);
    await sleep(250);
    await click(appWin, ".modal .btn-primary", "Create app");
    await sleep(700);
    await click(appWin, ".project-actions .btn-primary", "Start");
    await sleep(1600);
    const port = apiPort();
    for (const p of ["/products", "/products", "/"]) {
      await hit(port, p);
      await sleep(350);
    }
    await sleep(600);
  });

  await scene("browser", 5, async () => {
    events.whoosh.push(now());
    // Put the app on the project page now, while it is off screen.
    await js(appWin, `document.querySelector(".crumb")?.click()`);
    show(browserWin);
    await sleep(450);
    await click(browserWin, ".address", null, 700);
    await js(browserWin, `go("web.acme.test", "https://web.acme.test:${HTTPS_PORT}/", "Acme")`);
    await sleep(2300);
    await click(browserWin, ".address", null, 400);
    await js(browserWin, `go("api.acme.test/products", "https://api.acme.test:${HTTPS_PORT}/products", "api.acme.test")`);
    await sleep(1400);
  });

  await scene("outro", 6, async () => {
    events.whoosh.push(now());
    show(appWin);
    await sleep(2500);
    events.whoosh.push(now());
    await js(cardsWin, "clear()");
    await sleep(100);
    show(cardsWin);
    await js(cardsWin, "show('outro')");
    await sleep(2000);
  });
  await sleep(1200);

  recording = false;
  await loop;
  await Promise.all(writes);
  const total = now();
  fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify({ total, frames, events }, null, 2));
  console.log(`recorded ${frames.length} frames over ${(total / 1000).toFixed(1)}s (${(frames.length / (total / 1000)).toFixed(1)} fps), size ${JSON.stringify(frames[0]?.size)}`);
}

// ---------- start ----------

app.on("browser-window-created", (_e, win) => {
  if (appWin) return;
  appWin = win;
  win.setContentSize(SIZE.width, SIZE.height);
  win.center();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once("did-finish-load", () => {
    run()
      .catch((err) => {
        console.error("demo failed:", err);
        process.exitCode = 1;
      })
      .finally(() => {
        webServer?.kill();
        app.quit();
      });
  });
});

app.whenReady().then(() => {
  session.defaultSession.setCertificateVerifyProc((req, callback) => {
    callback(req.hostname === "acme.test" || req.hostname.endsWith(".acme.test") ? 0 : -3);
  });
});

app.on("will-quit", () => webServer?.kill());

(async () => {
  for (const port of [5173, 5180, 5190]) {
    if (await isFree(port)) {
      webPort = port;
      break;
    }
  }
  // The storefront is "already running" before Lokal opens, like a dev server in another terminal.
  webServer = spawn(process.platform === "win32" ? "node.exe" : "node", ["server.js"], {
    cwd: path.join(SAMPLE, "web"),
    env: { ...process.env, PORT: String(webPort), ELECTRON_RUN_AS_NODE: "" },
    stdio: "ignore",
  });
  console.log(`sample storefront on :${webPort}`);
  await sleep(500);
  require(path.join(ROOT, "out/main/index.js"));
})();
