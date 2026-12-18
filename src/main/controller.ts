import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import type {
  ActionResult,
  AppState,
  ListeningPort,
  LogLine,
  Project,
  ProjectInput,
  ProxyStatus,
  Settings,
  SystemStatus,
} from "@shared/types";
import { normalizeDomain, validateDomain } from "@shared/domains";
import { CertificateAuthority } from "./certs";
import { runElevated } from "./elevate";
import { HOSTS_PATH, hostsStatus, syncHosts } from "./hosts";
import { describePortOwner, scanListeningPorts, suggestPort } from "./ports";
import { ProcessManager } from "./processes";
import { isPortReachable, ProxyServer, type Route } from "./proxy";
import { Store } from "./store";
import { isCaTrusted, trustCa } from "./trust";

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
    for (const project of this.store.projects) {
      if (project.autoStart && project.command) {
        this.processes.start(project, this.publicUrl(project)).catch(() => {});
      }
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
    const projects = this.store.projects;
    return {
      projects,
      runtime: this.processes.allRuntime(projects.map((p) => p.id)),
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

  publicUrl(project: Project): string {
    const domain = project.domains[0] ?? "localhost";
    const { httpsPort, httpPort } = this.proxyStatus;
    if (this.proxyStatus.tls && httpsPort) return `https://${domain}${httpsPort === 443 ? "" : `:${httpsPort}`}`;
    return `http://${domain}${!httpPort || httpPort === 80 ? "" : `:${httpPort}`}`;
  }

  private rebuildRoutes(): void {
    this.routes.clear();
    for (const p of this.store.projects) {
      const route: Route = {
        projectId: p.id,
        name: p.name,
        port: p.port,
        rewriteHost: p.rewriteHost,
        managed: Boolean(p.command),
      };
      for (const d of p.domains) this.routes.set(d, route);
    }
  }

  private allDomains(): string[] {
    return this.store.projects.flatMap((p) => p.domains);
  }

  private async pollReachability(): Promise<void> {
    await Promise.all(
      this.store.projects.map(async (p) => {
        const runtime = this.processes.getRuntime(p.id);
        // A starting process reports readiness itself.
        if (runtime.status === "starting" || runtime.status === "stopping") return;
        this.processes.setReachable(p.id, await isPortReachable(p.port, 400));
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

  validate(input: ProjectInput): { project?: Project; error?: string } {
    const name = input.name.trim();
    if (!name) return { error: "Name is required" };
    const domains = [...new Set(input.domains.map(normalizeDomain).filter(Boolean))];
    if (domains.length === 0) return { error: "Add at least one domain" };
    for (const d of domains) {
      const err = validateDomain(d);
      if (err) return { error: err };
      const owner = this.store.projects.find((p) => p.id !== input.id && p.domains.includes(d));
      if (owner) return { error: `${d} is already used by ${owner.name}` };
    }
    const port = Math.trunc(Number(input.port));
    if (!Number.isFinite(port) || port < 1 || port > 65535) return { error: "Port must be between 1 and 65535" };
    const { httpPort, httpsPort } = this.proxyStatus;
    if (port === httpPort || port === httpsPort) return { error: `Port ${port} is used by the Lokal proxy` };
    const command = input.command.trim();
    if (command && !input.cwd.trim()) return { error: "Choose the project folder to run the command in" };

    return {
      project: {
        id: input.id ?? randomUUID(),
        name,
        domains,
        port,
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

  async saveProject(input: ProjectInput): Promise<ActionResult & { project?: Project }> {
    const { project, error } = this.validate(input);
    if (!project) return { ok: false, error };
    const previous = this.store.projects.find((p) => p.id === project.id);
    this.store.upsertProject(project);
    const domainsChanged = !previous || previous.domains.join() !== project.domains.join();
    let warning: string | undefined;
    if (domainsChanged) warning = await this.afterDomainsChanged();
    else this.rebuildRoutes();
    if (previous && this.processes.isRunning(project.id) && (previous.port !== project.port || previous.command !== project.command)) {
      warning = [warning, "Restart the dev server to apply the new port or command."].filter(Boolean).join(" ");
    }
    this.scheduleEmit();
    return { ok: true, project, warning };
  }

  async deleteProject(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    this.processes.clearLogs(id);
    this.store.deleteProject(id);
    const warning = await this.afterDomainsChanged();
    this.scheduleEmit();
    return { ok: true, warning };
  }

  async startProject(id: string): Promise<ActionResult> {
    const project = this.store.projects.find((p) => p.id === id);
    if (!project) return { ok: false, error: "Project not found" };
    try {
      await this.processes.start(project, this.publicUrl(project));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: message(err) };
    }
  }

  async stopProject(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    return { ok: true };
  }

  async restartProject(id: string): Promise<ActionResult> {
    await this.processes.stop(id);
    return this.startProject(id);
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
      projectId: this.store.projects.find((proj) => proj.port === p.port)?.id,
    }));
  }

  suggestPort(): Promise<number> {
    return suggestPort(this.store.projects.map((p) => p.port));
  }
}
