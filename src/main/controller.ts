import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import type {
  ActionResult,
  App,
  AppInput,
  AppState,
  AppView,
  ListeningPort,
  LogLine,
  Project,
  ProjectInput,
  ProxyStatus,
  Settings,
  SystemStatus,
} from "@shared/types";
import { normalizeDomain, validateDomain } from "@shared/domains";
import { viewApps } from "@shared/model";
import { CertificateAuthority } from "./certs";
import { runElevated } from "./elevate";
import { HOSTS_PATH, hostsStatus, syncHosts } from "./hosts";
import { describePortOwner, pickFreePort, scanListeningPorts } from "./ports";
import { ProcessManager } from "./processes";
import { isPortReachable, ProxyServer, type Route } from "./proxy";
import { Store } from "./store";
import { isCaTrusted, trustCa, untrustCa } from "./trust";

const REACHABILITY_INTERVAL_MS = 2500;

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export declare interface Controller {
  on(event: "state", listener: (state: AppState) => void): this;
  on(event: "log", listener: (line: LogLine) => void): this;
}

export class Controller extends EventEmitter {
  readonly store: Store;
  readonly ca: CertificateAuthority;
  readonly processes = new ProcessManager();
  private proxy: ProxyServer;
  private routes = new Map<string, Route>();
  private proxyStatus: ProxyStatus = { running: false, tls: false };
  private system: SystemStatus;
  private dataDir: string;
  private emitTimer: NodeJS.Timeout | null = null;
  private poller: NodeJS.Timeout | null = null;

  constructor(dataDir: string) {
    super();
    this.dataDir = dataDir;
    this.store = new Store(dataDir);
    this.ca = new CertificateAuthority(path.join(dataDir, "certs"));
    this.system = {
      caTrusted: false,
      caPath: this.ca.caCertPath,
      hostsInSync: true,
      hostsMissing: [],
      hostsPath: HOSTS_PATH,
      platform: process.platform,
    };
    this.proxy = new ProxyServer({
      ca: this.ca,
      resolve: (hostname) => this.routes.get(hostname),
      routes: () => [...this.routes].map(([domain, route]) => ({ domain, route })),
      onError: (msg) => {
        this.proxyStatus = { ...this.proxyStatus, error: msg };
        this.scheduleEmit();
      },
    });
    this.processes.on("change", () => this.scheduleEmit());
    this.processes.on("log", (line) => this.emit("log", line));
    this.rebuildRoutes();
  }

  async init(): Promise<void> {
    await Promise.all([this.startProxy(), this.refreshSystem()]);
    for (const app of this.store.apps) {
      if (app.autoStart && app.command) void this.startApp(app.id);
    }
    this.poller = setInterval(() => void this.pollReachability(), REACHABILITY_INTERVAL_MS);
    void this.pollReachability();
  }

  async shutdown(): Promise<void> {
    if (this.poller) clearInterval(this.poller);
    await this.processes.stopAll();
    await this.proxy.stop();
  }

  // ---------- state ----------

  getState(): AppState {
    const { projects } = this.store;
    return {
      projects,
      apps: this.views(),
      runtime: this.processes.allRuntime(this.store.apps.map((a) => a.id)),
      settings: this.store.settings,
      proxy: this.proxyStatus,
      system: this.system,
    };
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit("state", this.getState());
    }, 30);
  }

  /** Apps with their hostnames resolved against their project's domain. */
  views(): AppView[] {
    return viewApps(this.store.apps, this.store.projects);
  }

  view(id: string): AppView | undefined {
    return this.views().find((a) => a.id === id);
  }

  publicUrl(app: AppView): string {
    const domain = app.domains[0] ?? "localhost";
    const { httpsPort, httpPort } = this.proxyStatus;
    if (this.proxyStatus.tls && httpsPort) return `https://${domain}${httpsPort === 443 ? "" : `:${httpsPort}`}`;
    return `http://${domain}${!httpPort || httpPort === 80 ? "" : `:${httpPort}`}`;
  }

  private rebuildRoutes(): void {
    this.routes.clear();
    for (const app of this.views()) {
      const route: Route = {
        appId: app.id,
        name: app.name,
        port: app.port,
        rewriteHost: app.rewriteHost,
        managed: Boolean(app.command),
      };
      for (const d of app.domains) this.routes.set(d, route);
    }
  }

  private allDomains(): string[] {
    return this.views().flatMap((a) => a.domains);
  }

  private async pollReachability(): Promise<void> {
    await Promise.all(
      this.store.apps.map(async (a) => {
        const runtime = this.processes.getRuntime(a.id);
        // A starting process reports readiness itself.
        if (runtime.status === "starting" || runtime.status === "stopping") return;
        this.processes.setReachable(a.id, await isPortReachable(a.port, 400));
      })
    );
  }

  // ---------- proxy & system ----------

  async startProxy(): Promise<ActionResult> {
    const s = this.store.settings;
    try {
      const ports = await this.proxy.start({
        tls: s.tls,
        httpPort: s.httpPort,
        httpsPort: s.httpsPort,
        redirectToHttps: s.redirectToHttps,
      });
      const fellBack = await this.describeFallback(ports);
      this.proxyStatus = { running: true, tls: s.tls && Boolean(ports.httpsPort), ...ports, error: fellBack };
      this.scheduleEmit();
      return { ok: true, warning: fellBack };
    } catch (err) {
      this.proxyStatus = { running: false, tls: s.tls, error: message(err) };
      this.scheduleEmit();
      return { ok: false, error: message(err) };
    }
  }

  /** Explain why the proxy is not on its preferred ports, naming whoever holds them. */
  private async describeFallback(ports: { httpPort?: number; httpsPort?: number }): Promise<string | undefined> {
    const issues = this.proxy.bindIssues;
    if (issues.length === 0) return undefined;
    const actual = [ports.httpsPort, ports.httpPort].filter(Boolean).join(" and ");
    const list = (nums: number[]) => (nums.length > 1 ? `Ports ${nums.join(" and ")} are` : `Port ${nums[0]} is`);

    const byOwner = new Map<string, number[]>();
    const denied: number[] = [];
    for (const { port, code } of issues) {
      if (code === "EADDRINUSE") {
        const owner = (await describePortOwner(port)) ?? "another program";
        byOwner.set(owner, [...(byOwner.get(owner) ?? []), port]);
      } else {
        denied.push(port);
      }
    }
    const reasons = [
      ...[...byOwner].map(([owner, nums]) => `${list(nums)} in use by ${owner}.`),
      ...(denied.length ? [`${list(denied)} blocked for apps without administrator rights.`] : []),
    ];
    const fix = byOwner.size
      ? ` Stop ${[...byOwner.keys()].map((o) => o.replace(/ \(pid \d+\)$/, "")).join(" and ")}, then click Retry, to get URLs without a port.`
      : "";
    return `${reasons.join(" ")} Lokal is using ${actual} for now.${fix}`;
  }

  async refreshSystem(): Promise<void> {
    const [caTrusted, hosts] = await Promise.all([
      isCaTrusted(this.ca).catch(() => false),
      Promise.resolve(hostsStatus(this.allDomains())),
    ]);
    this.system = { ...this.system, caTrusted, hostsInSync: hosts.inSync, hostsMissing: hosts.missing };
    this.scheduleEmit();
  }

  async trustCa(): Promise<ActionResult> {
    try {
      await trustCa(this.ca);
      await this.refreshSystem();
      return this.system.caTrusted ? { ok: true } : { ok: false, error: "The CA was not added to the trust store." };
    } catch (err) {
      await this.refreshSystem();
      return { ok: false, error: message(err) };
    }
  }

  /**
   * Remove the CA from the OS trust store and delete its key. A fresh, untrusted CA
   * takes its place so HTTPS keeps serving (with browser warnings) until trusted again.
   */
  async removeCa(): Promise<ActionResult> {
    try {
      await untrustCa(this.ca);
    } catch (err) {
      await this.refreshSystem();
      return { ok: false, error: message(err) };
    }
    this.ca.reset();
    // The proxy caches the default certificate, so restart it on the new CA.
    const proxy = await this.startProxy();
    await this.refreshSystem();
    return { ok: true, warning: proxy.ok ? proxy.warning : proxy.error };
  }

  async syncHosts(): Promise<ActionResult> {
    try {
      await syncHosts(this.allDomains(), this.dataDir);
      await this.refreshSystem();
      return { ok: true };
    } catch (err) {
      await this.refreshSystem();
      return { ok: false, error: `Hosts file not updated: ${message(err)}` };
    }
  }

  async allowLowPorts(): Promise<ActionResult> {
    if (process.platform !== "linux") return { ok: true };
    try {
      await runElevated(
        "sysctl -w net.ipv4.ip_unprivileged_port_start=80 && " +
          "echo 'net.ipv4.ip_unprivileged_port_start=80' > /etc/sysctl.d/99-lokal.conf"
      );
      return this.startProxy();
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  }

  private async afterDomainsChanged(): Promise<string | undefined> {
    this.rebuildRoutes();
    if (this.store.settings.autoSyncHosts) {
      const result = await this.syncHosts();
      if (!result.ok) return result.error;
    } else {
      await this.refreshSystem();
    }
    return undefined;
  }

  // ---------- projects ----------

  async saveProject(input: ProjectInput): Promise<ActionResult & { project?: Project }> {
    const name = input.name.trim();
    if (!name) return { ok: false, error: "Name is required" };
    const domain = normalizeDomain(input.domain);
    const domainError = validateDomain(domain);
    if (domainError) return { ok: false, error: domainError };
    const clash = this.store.projects.find((p) => p.id !== input.id && p.domain === domain);
    if (clash) return { ok: false, error: `${domain} is already the domain of ${clash.name}` };

    const project: Project = { id: input.id ?? randomUUID(), name, domain };
    const previous = this.store.projects.find((p) => p.id === project.id);
    // Moving a project moves its apps; make sure none of their new names is taken.
    if (previous && previous.domain !== domain) {
      const moved = viewApps(
        this.store.apps.filter((a) => a.projectId === project.id),
        [project]
      ).flatMap((a) => a.domains);
      const others = new Set(this.views().filter((a) => a.projectId !== project.id).flatMap((a) => a.domains));
      const taken = moved.find((d) => others.has(d));
      if (taken) return { ok: false, error: `${taken} is already used by another app` };
    }

    this.store.upsertProject(project);
    const warning = previous?.domain !== domain ? await this.afterDomainsChanged() : undefined;
    this.scheduleEmit();
    return { ok: true, project, warning };
  }

  async deleteProject(id: string): Promise<ActionResult> {
    const apps = this.store.apps.filter((a) => a.projectId === id);
    await Promise.all(apps.map((a) => this.processes.stop(a.id)));
    for (const a of apps) this.processes.clearLogs(a.id);
    this.store.deleteProject(id);
    const warning = await this.afterDomainsChanged();
    this.scheduleEmit();
    return { ok: true, warning };
  }

  async startProject(id: string): Promise<ActionResult> {
    const apps = this.store.apps.filter((a) => a.projectId === id && a.command && !this.processes.isRunning(a.id));
    const errors: string[] = [];
    for (const app of apps) {
      const result = await this.startApp(app.id);
      if (!result.ok) errors.push(`${app.name}: ${result.error}`);
    }
    return errors.length ? { ok: false, error: errors.join(" ") } : { ok: true };
  }

  async stopProject(id: string): Promise<ActionResult> {
    await Promise.all(this.store.apps.filter((a) => a.projectId === id).map((a) => this.processes.stop(a.id)));
    return { ok: true };
  }

  // ---------- apps ----------

  private takenPorts(exceptAppId?: string): number[] {
    const own = [this.proxyStatus.httpPort, this.proxyStatus.httpsPort].filter((p): p is number => Boolean(p));
    return [...own, ...this.store.apps.filter((a) => a.id !== exceptAppId).map((a) => a.port)];
  }

  async validateApp(input: AppInput): Promise<{ app?: App; error?: string }> {
    const name = input.name.trim();
    if (!name) return { error: "Name is required" };
    const project = this.store.projects.find((p) => p.id === input.projectId);
    if (!project) return { error: "Choose a project" };

    const subdomain = input.subdomain.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
    const aliases = [...new Set(input.aliases.map(normalizeDomain).filter(Boolean))];
    const draft = { ...input, subdomain, aliases } as App;
    const [view] = viewApps([draft], [project]);
    const others = this.views().filter((a) => a.id !== input.id);
    for (const d of view.domains) {
      const err = validateDomain(d);
      if (err) return { error: err };
      const owner = others.find((a) => a.domains.includes(d));
      if (owner) return { error: `${d} is already used by ${owner.name}` };
    }

    let port: number;
    let autoPort: boolean;
    const previous = this.store.apps.find((a) => a.id === input.id);
    if (input.port === null) {
      autoPort = true;
      // Keep the port an auto app already has, so its URL keeps pointing at the same server.
      port = previous?.autoPort ? previous.port : await pickFreePort(this.takenPorts(input.id));
    } else {
      autoPort = false;
      port = Math.trunc(Number(input.port));
      if (!Number.isFinite(port) || port < 1 || port > 65535) return { error: "Port must be between 1 and 65535" };
      if (port === this.proxyStatus.httpPort || port === this.proxyStatus.httpsPort) {
        return { error: `Port ${port} is used by the Lokal proxy` };
      }
      const portOwner = this.store.apps.find((a) => a.id !== input.id && a.port === port);
      if (portOwner) return { error: `Port ${port} is already used by ${portOwner.name}` };
    }

    const command = input.command.trim();
    if (command && !input.cwd.trim()) return { error: "Choose the folder to run the command in" };

    return {
      app: {
        id: input.id ?? randomUUID(),
        projectId: project.id,
        name,
        subdomain,
        aliases,
        port,
        autoPort,
        cwd: input.cwd.trim(),
        command,
        env: Object.fromEntries(
          Object.entries(input.env ?? {})
            .map(([k, v]) => [k.trim(), v] as const)
            .filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
        ),
        rewriteHost: Boolean(input.rewriteHost),
        autoStart: Boolean(input.autoStart) && Boolean(command),
      },
    };
  }

  async saveApp(input: AppInput): Promise<ActionResult & { app?: App }> {
    let result: { app?: App; error?: string };
    try {
      result = await this.validateApp(input);
    } catch (err) {
      return { ok: false, error: message(err) };
    }
    const { app, error } = result;
    if (!app) return { ok: false, error };
    const before = this.view(app.id);
    this.store.upsertApp(app);
    const after = this.view(app.id)!;
    let warning: string | undefined;
    if (!before || before.domains.join() !== after.domains.join()) warning = await this.afterDomainsChanged();
    else this.rebuildRoutes();
    if (before && this.processes.isRunning(app.id) && (before.port !== app.port || before.command !== app.command)) {
      warning = [warning, "Restart the dev server to apply the new port or command."].filter(Boolean).join(" ");
    }
    this.scheduleEmit();
    return { ok: true, app, warning };
  }

  async deleteApp(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    this.processes.clearLogs(id);
    this.store.deleteApp(id);
    const warning = await this.afterDomainsChanged();
    this.scheduleEmit();
    return { ok: true, warning };
  }

  async startApp(id: string): Promise<ActionResult> {
    let app = this.store.apps.find((a) => a.id === id);
    if (!app) return { ok: false, error: "App not found" };
    try {
      // An auto port someone else took since: move to a free one instead of failing.
      if (app.autoPort && app.command && !this.processes.isRunning(id) && (await isPortReachable(app.port, 300))) {
        app = { ...app, port: await pickFreePort(this.takenPorts(id)) };
        this.store.upsertApp(app);
        this.rebuildRoutes();
        this.scheduleEmit();
      }
      const view = this.view(id)!;
      await this.processes.start(view, this.publicUrl(view));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  }

  async stopApp(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    return { ok: true };
  }

  async restartApp(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    return this.startApp(id);
  }

  async updateSettings(patch: Partial<Settings>): Promise<ActionResult> {
    const before = this.store.settings;
    const after = this.store.updateSettings(patch);
    const proxyKeys: (keyof Settings)[] = ["tls", "httpPort", "httpsPort", "redirectToHttps"];
    if (proxyKeys.some((k) => before[k] !== after[k])) {
      const result = await this.startProxy();
      if (!result.ok) return result;
    }
    if (!before.autoSyncHosts && after.autoSyncHosts) await this.syncHosts();
    this.scheduleEmit();
    return { ok: true };
  }

  async scanPorts(): Promise<ListeningPort[]> {
    const own = [this.proxyStatus.httpPort, this.proxyStatus.httpsPort].filter((p): p is number => Boolean(p));
    const ports = await scanListeningPorts({ ports: own, pid: process.pid });
    return ports.map((p) => ({
      ...p,
      appId: this.store.apps.find((a) => a.port === p.port)?.id,
    }));
  }

}
