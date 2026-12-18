import * as path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  nativeImage,
  nativeTheme,
  shell,
  Tray,
} from "electron";
import type { AppInput, AppState, AppView, ProjectInput, Settings } from "@shared/types";
import { Controller } from "./controller";
import { detectApp } from "./detect";

const isMac = process.platform === "darwin";
let controller: Controller;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function resource(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "resources", name)
    : path.join(__dirname, "../../resources", name);
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 880,
    minHeight: 560,
    show: false,
    title: "Lokal",
    icon: resource("icon.png"),
    backgroundColor: "#0a0a0a",
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: { x: 16, y: 18 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => window?.show());
  window.on("close", (event) => {
    if (!quitting && controller.store.settings.runInTray) {
      event.preventDefault();
      window?.hide();
      if (isMac) app.dock?.hide();
    }
  });
  window.on("closed", () => (window = null));

  // Links open in the user's browser, never inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== window?.webContents.getURL()) event.preventDefault();
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function showWindow(): void {
  if (isMac) void app.dock?.show();
  if (!window) createWindow();
  else {
    window.show();
    window.focus();
  }
}

function statusDot(status: string, reachable: boolean): string {
  if (status === "running" || reachable) return "●";
  if (status === "starting" || status === "stopping") return "◐";
  if (status === "crashed") return "✕";
  return "○";
}

function appMenu(state: AppState, a: AppView): MenuItemConstructorOptions {
  const rt = state.runtime[a.id];
  const url = controller.publicUrl(a);
  const active = rt.status === "running" || rt.status === "starting";
  return {
    label: `${statusDot(rt.status, rt.reachable)}  ${a.domains[0] ?? a.name}`,
    submenu: [
      { label: "Open in browser", click: () => void shell.openExternal(url) },
      ...(a.command
        ? [
            active
              ? { label: "Stop dev server", click: () => void controller.stopApp(a.id) }
              : { label: "Start dev server", click: () => void controller.startApp(a.id) },
            { label: "Restart dev server", enabled: active, click: () => void controller.restartApp(a.id) },
          ]
        : [{ label: `Forwarding to port ${a.port}`, enabled: false }]),
    ],
  };
}

function updateTray(state: AppState): void {
  if (!tray) return;
  const projectItems: MenuItemConstructorOptions[] = state.projects.flatMap((p) => {
    const apps = state.apps.filter((a) => a.projectId === p.id);
    return [
      { label: `${p.name} — ${p.domain}`, enabled: false },
      ...(apps.length ? apps.map((a) => appMenu(state, a)) : [{ label: "   No apps yet", enabled: false }]),
    ];
  });
  const proxyLabel = state.proxy.running
    ? `Proxy running on ${[state.proxy.httpsPort, state.proxy.httpPort].filter(Boolean).join(" / ")}`
    : "Proxy stopped";
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: proxyLabel, enabled: false },
      { type: "separator" },
      ...(projectItems.length ? projectItems : [{ label: "No projects yet", enabled: false }]),
      { type: "separator" },
      { label: "Show Lokal", click: showWindow },
      { label: "Quit Lokal", accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
    ])
  );
  const running = Object.values(state.runtime).filter((r) => r.status === "running").length;
  tray.setToolTip(`Lokal — ${running} running`);
}

function createTray(): void {
  const image = nativeImage.createFromPath(resource(isMac ? "trayTemplate.png" : "tray.png"));
  if (isMac) image.setTemplateImage(true);
  tray = new Tray(image);
  if (!isMac) tray.on("click", showWindow);
  updateTray(controller.getState());
}

function registerIpc(): void {
  const handle = (channel: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (_event, ...args) => fn(...args));

  handle("state:get", () => controller.getState());
  handle("logs:get", (id: string) => controller.processes.getLogs(id));
  handle("logs:clear", (id: string) => controller.processes.clearLogs(id));
  handle("project:save", (input: ProjectInput) => controller.saveProject(input));
  handle("project:delete", (id: string) => controller.deleteProject(id));
  handle("project:start", (id: string) => controller.startProject(id));
  handle("project:stop", (id: string) => controller.stopProject(id));
  handle("app:save", (input: AppInput) => controller.saveApp(input));
  handle("app:delete", (id: string) => controller.deleteApp(id));
  handle("app:start", (id: string) => controller.startApp(id));
  handle("app:stop", (id: string) => controller.stopApp(id));
  handle("app:restart", (id: string) => controller.restartApp(id));
  handle("settings:update", (patch: Partial<Settings>) => controller.updateSettings(patch));
  handle("proxy:restart", () => controller.startProxy());
  handle("system:trust", () => controller.trustCa());
  handle("system:untrust", () => controller.removeCa());
  handle("system:syncHosts", () => controller.syncHosts());
  handle("system:allowLowPorts", () => controller.allowLowPorts());
  handle("system:refresh", () => controller.refreshSystem());
  handle("ports:scan", () => controller.scanPorts());
  handle("app:detect", (dir: string) => detectApp(dir));
  handle("dialog:folder", async () => {
    const result = await dialog.showOpenDialog(window!, { properties: ["openDirectory"] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle("shell:openUrl", (url: string) => {
    if (/^https?:\/\//.test(url)) return shell.openExternal(url);
  });
  handle("shell:openPath", (p: string) => shell.openPath(p));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);

  app.whenReady().then(async () => {
    // Lokal is dark only: native menus, dialogs and scrollbars follow.
    nativeTheme.themeSource = "dark";
    app.setName("Lokal");
    // A packaged app takes its Dock icon from icon.icns; `npm run dev` would show Electron's.
    if (isMac && !app.isPackaged) app.dock?.setIcon(resource("icon.png"));
    controller = new Controller(app.getPath("userData"));
    controller.on("state", (state) => {
      window?.webContents.send("state", state);
      updateTray(state);
    });
    controller.on("log", (line) => window?.webContents.send("log", line));
    registerIpc();
    createWindow();
    createTray();
    await controller.init();
  });

  app.on("activate", showWindow);

  app.on("window-all-closed", () => {
    if (!controller?.store.settings.runInTray) app.quit();
  });

  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    // Stop dev servers before exiting so none are left orphaned on their ports.
    const timeout = new Promise((r) => setTimeout(r, 8000));
    void Promise.race([controller?.shutdown(), timeout]).finally(() => {
      controller?.processes.killAllSync();
      app.exit(0);
    });
  });
}
