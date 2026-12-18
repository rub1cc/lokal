/** A group of apps that share a base domain, such as project1 → project1.com. */
export interface Project {
  id: string;
  name: string;
  /** Base domain. Apps live on it or on subdomains of it. */
  domain: string;
}

export type ProjectInput = Omit<Project, "id"> & { id?: string };

/** A dev server or forward inside a project, routed to one local port. */
export interface App {
  id: string;
  projectId: string;
  name: string;
  /** Label(s) in front of the project domain: "api" → api.project1.com. Empty means the project domain itself. */
  subdomain: string;
  /** Extra full hostnames, outside the project domain if needed. */
  aliases: string[];
  /** Port the dev server listens on (upstream of the proxy). */
  port: number;
  /** Lokal picked the port; it may pick another if this one is taken. */
  autoPort: boolean;
  /** Working directory for `command`. Empty for forward-only apps. */
  cwd: string;
  /**
   * Shell command that starts the dev server. Empty means forward-only:
   * Lokal just routes the domain to `port` and does not manage a process.
   * `{port}` is replaced with the port number.
   */
  command: string;
  /** Extra environment variables for the dev server. */
  env: Record<string, string>;
  /** Rewrite the Host header to `localhost:<port>` (for servers that reject unknown hosts). */
  rewriteHost: boolean;
  /** Start this dev server when Lokal launches. */
  autoStart: boolean;
}

/** `port: null` asks Lokal to pick a free port. */
export type AppInput = Omit<App, "id" | "port" | "autoPort"> & { id?: string; port: number | null };

/** An app with its hostnames resolved against its project's domain. */
export type AppView = App & { domains: string[] };

export type ProcessStatus = "stopped" | "starting" | "running" | "crashed" | "stopping";

export interface AppRuntime {
  id: string;
  /** Status of the managed process. Forward-only apps are always "stopped". */
  status: ProcessStatus;
  pid?: number;
  exitCode?: number | null;
  startedAt?: number;
  /** Whether something is accepting TCP connections on the project's port. */
  reachable: boolean;
}

export interface Settings {
  /** Serve HTTPS with a locally trusted CA. */
  tls: boolean;
  httpPort: number;
  httpsPort: number;
  /** Redirect http:// to https:// when TLS is on. */
  redirectToHttps: boolean;
  /** Write project domains to the hosts file automatically when they change. */
  autoSyncHosts: boolean;
  /** Keep running in the tray when the window is closed. */
  runInTray: boolean;
}

export interface ProxyStatus {
  running: boolean;
  /** Port actually bound for HTTP (may differ from settings when a fallback was used). */
  httpPort?: number;
  httpsPort?: number;
  error?: string;
  tls: boolean;
}

export interface SystemStatus {
  caTrusted: boolean;
  caPath: string;
  /** Domains missing from (or stale in) the hosts file. */
  hostsInSync: boolean;
  hostsMissing: string[];
  hostsPath: string;
  platform: "darwin" | "win32" | "linux" | (string & {});
}

export interface AppState {
  projects: Project[];
  apps: AppView[];
  runtime: Record<string, AppRuntime>;
  settings: Settings;
  proxy: ProxyStatus;
  system: SystemStatus;
}

export interface LogLine {
  appId: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
  time: number;
}

/** A TCP port something on this machine is listening on. */
export interface ListeningPort {
  port: number;
  pid?: number;
  command?: string;
  /** App already routed to this port, if any. */
  appId?: string;
  /** The process looks like a dev server (node, bun, python, ...). */
  dev?: boolean;
  /** Working directory of a dev server process, when the OS reports it. */
  cwd?: string;
}

/** Suggested app values derived from a folder. */
export interface AppDetection {
  name: string;
  command: string;
  framework?: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Set when the action succeeded but a follow-up step (such as hosts sync) did not. */
  warning?: string;
}

/** The API exposed to the renderer through the preload bridge. */
export interface LokalApi {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): () => void;
  onLog(listener: (line: LogLine) => void): () => void;
  getLogs(appId: string): Promise<LogLine[]>;
  clearLogs(appId: string): Promise<void>;

  saveProject(input: ProjectInput): Promise<ActionResult & { project?: Project }>;
  /** Deletes the project and every app in it. */
  deleteProject(id: string): Promise<ActionResult>;
  startProject(id: string): Promise<ActionResult>;
  stopProject(id: string): Promise<ActionResult>;

  saveApp(input: AppInput): Promise<ActionResult & { app?: App }>;
  deleteApp(id: string): Promise<ActionResult>;
  startApp(id: string): Promise<ActionResult>;
  stopApp(id: string): Promise<ActionResult>;
  restartApp(id: string): Promise<ActionResult>;

  updateSettings(patch: Partial<Settings>): Promise<ActionResult>;
  restartProxy(): Promise<ActionResult>;
  trustCa(): Promise<ActionResult>;
  /** Remove the CA from the OS trust store and delete its private key. */
  removeCa(): Promise<ActionResult>;
  syncHosts(): Promise<ActionResult>;
  /** Linux only: let unprivileged processes bind ports 80 and 443. */
  allowLowPorts(): Promise<ActionResult>;
  refreshSystem(): Promise<void>;

  scanPorts(): Promise<ListeningPort[]>;
  pickFolder(): Promise<string | null>;
  detectApp(dir: string): Promise<AppDetection>;
  openUrl(url: string): Promise<void>;
  openPath(path: string): Promise<void>;
}
