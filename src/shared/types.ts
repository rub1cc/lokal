/** A local site: one or more hostnames routed to a dev server port. */
export interface Project {
  id: string;
  name: string;
  /** Hostnames served by this project. The first one is the primary URL. */
  domains: string[];
  /** Port the dev server listens on (upstream of the proxy). */
  port: number;
  /** Working directory for `command`. Empty for forward-only projects. */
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

export type ProjectInput = Omit<Project, "id"> & { id?: string };

export type ProcessStatus = "stopped" | "starting" | "running" | "crashed" | "stopping";

export interface ProjectRuntime {
  id: string;
  /** Status of the managed process. Forward-only projects are always "stopped". */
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
  runtime: Record<string, ProjectRuntime>;
  settings: Settings;
  proxy: ProxyStatus;
  system: SystemStatus;
}

export interface LogLine {
  projectId: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
  time: number;
}

/** A TCP port something on this machine is listening on. */
export interface ListeningPort {
  port: number;
  pid?: number;
  command?: string;
  /** Project already routed to this port, if any. */
  projectId?: string;
  /** The process looks like a dev server (node, bun, python, ...). */
  dev?: boolean;
}

/** Suggested project values derived from a folder. */
export interface ProjectDetection {
  name: string;
  domain: string;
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
  getLogs(projectId: string): Promise<LogLine[]>;
  clearLogs(projectId: string): Promise<void>;

  saveProject(input: ProjectInput): Promise<ActionResult & { project?: Project }>;
  deleteProject(id: string): Promise<ActionResult>;
  startProject(id: string): Promise<ActionResult>;
  stopProject(id: string): Promise<ActionResult>;
  restartProject(id: string): Promise<ActionResult>;

  updateSettings(patch: Partial<Settings>): Promise<ActionResult>;
  restartProxy(): Promise<ActionResult>;
  trustCa(): Promise<ActionResult>;
  syncHosts(): Promise<ActionResult>;
  /** Linux only: let unprivileged processes bind ports 80 and 443. */
  allowLowPorts(): Promise<ActionResult>;
  refreshSystem(): Promise<void>;

  scanPorts(): Promise<ListeningPort[]>;
  pickFolder(): Promise<string | null>;
  detectProject(dir: string): Promise<ProjectDetection>;
  suggestPort(): Promise<number>;
  openUrl(url: string): Promise<void>;
  openPath(path: string): Promise<void>;
}
