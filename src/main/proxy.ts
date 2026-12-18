import * as http from "node:http";
import * as http2 from "node:http2";
import * as net from "node:net";
import type { CertificateAuthority } from "./certs";
import { errorPage } from "./pages";

export interface Route {
  projectId: string;
  name: string;
  port: number;
  rewriteHost: boolean;
  managed: boolean;
}

export interface ProxyOptions {
  tls: boolean;
  httpPort: number;
  httpsPort: number;
  redirectToHttps: boolean;
}

export interface ProxyHooks {
  resolve(hostname: string): Route | undefined;
  routes(): { domain: string; route: Route }[];
  ca: CertificateAuthority;
  onError?(message: string): void;
}

export interface BindIssue {
  port: number;
  code: string;
}

export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.replace(/^::ffff:/, "");
  return a === "::1" || a.startsWith("127.");
}

export interface BoundPorts {
  httpPort?: number;
  httpsPort?: number;
}

/** Headers that apply to a single connection and must not be forwarded (RFC 9110 §7.6.1). */
const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "http2-settings",
];

const LOOPBACKS = ["127.0.0.1", "::1"];
/** Upstream address that last answered for each port, so the next dial tries it first. */
const preferredLoopback = new Map<number, string>();

/** Connect to a dev server on loopback, trying IPv4 and IPv6 (Vite often binds ::1 only). */
export function connectLoopback(
  port: number,
  callback: (err: Error | null, socket?: net.Socket) => void,
  timeoutMs = 5000
): void {
  const first = preferredLoopback.get(port) ?? LOOPBACKS[0];
  const order = [first, ...LOOPBACKS.filter((h) => h !== first)];
  let lastError: Error | null = null;

  const attempt = (index: number): void => {
    if (index >= order.length) {
      callback(lastError ?? new Error("connect failed"));
      return;
    }
    const host = order[index];
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error("connect timeout")), timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.removeAllListeners("error");
      preferredLoopback.set(port, host);
      callback(null, socket);
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      lastError = err;
      attempt(index + 1);
    });
  };
  attempt(0);
}

export function isPortReachable(port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    connectLoopback(
      port,
      (err, socket) => {
        socket?.destroy();
        resolve(!err);
      },
      timeoutMs
    );
  });
}

function requestHost(req: http.IncomingMessage): string {
  const authority = (req.headers[":authority"] as string | undefined) ?? req.headers.host ?? "";
  return authority;
}

function hostnameOf(authority: string): string {
  if (authority.startsWith("[")) return authority.slice(1, authority.indexOf("]")).toLowerCase();
  return authority.split(":")[0].toLowerCase();
}

function upstreamHeaders(
  req: http.IncomingMessage,
  route: Route,
  proto: "http" | "https",
  keepUpgrade: boolean
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  const connectionTokens = String(req.headers.connection ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || name.startsWith(":")) continue;
    const lower = name.toLowerCase();
    if (!keepUpgrade && (HOP_BY_HOP.includes(lower) || connectionTokens.includes(lower))) continue;
    headers[lower] = value;
  }
  if (keepUpgrade) {
    headers.connection = "Upgrade";
    headers.upgrade = req.headers.upgrade ?? "websocket";
  }
  const authority = requestHost(req);
  headers.host = route.rewriteHost ? `localhost:${route.port}` : authority;
  const remote = req.socket?.remoteAddress ?? "127.0.0.1";
  headers["x-forwarded-for"] = req.headers["x-forwarded-for"]
    ? `${req.headers["x-forwarded-for"]}, ${remote}`
    : remote;
  headers["x-forwarded-host"] = authority;
  headers["x-forwarded-proto"] = proto;
  return headers;
}

function responseHeaders(res: http.IncomingMessage): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(res.headers)) {
    if (value === undefined || HOP_BY_HOP.includes(name)) continue;
    headers[name] = value;
  }
  return headers;
}

function sendPage(res: http.ServerResponse, status: number, html: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}

function writeRawResponse(socket: net.Socket, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${text}\n`);
}

export class ProxyServer {
  private servers: net.Server[] = [];
  private sockets = new Set<net.Socket>();
  private hooks: ProxyHooks;
  private options: ProxyOptions | null = null;
  private bound: BoundPorts = {};
  private issues: BindIssue[] = [];

  constructor(hooks: ProxyHooks) {
    this.hooks = hooks;
  }

  get ports(): BoundPorts {
    return this.bound;
  }

  /** Why the preferred ports were not used on the last start, if they were not. */
  get bindIssues(): BindIssue[] {
    return this.issues;
  }

  async start(options: ProxyOptions): Promise<BoundPorts> {
    await this.stop();
    this.options = options;
    this.issues = [];
    const bound: BoundPorts = {};
    const errors: string[] = [];

    try {
      bound.httpPort = await this.listenWithFallback(() => this.createHttpServer(), options.httpPort, [8080, 8081, 8888]);
    } catch (err) {
      errors.push(`HTTP: ${(err as Error).message}`);
    }
    if (options.tls) {
      try {
        bound.httpsPort = await this.listenWithFallback(() => this.createHttpsServer(), options.httpsPort, [8443, 9443]);
      } catch (err) {
        errors.push(`HTTPS: ${(err as Error).message}`);
      }
    }
    this.bound = bound;
    if (bound.httpPort === undefined && bound.httpsPort === undefined) {
      throw new Error(errors.join("; ") || "Could not bind any port");
    }
    if (errors.length) this.hooks.onError?.(errors.join("; "));
    return bound;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    await Promise.all(this.servers.map((s) => new Promise<void>((r) => s.close(() => r()))));
    this.servers = [];
    this.bound = {};
  }

  /** Bind the preferred port; if it is privileged or busy, try the fallbacks. */
  private async listenWithFallback(
    factory: () => net.Server,
    preferred: number,
    fallbacks: number[]
  ): Promise<number> {
    let lastError: Error | null = null;
    for (const port of [preferred, ...fallbacks.filter((p) => p !== preferred)]) {
      try {
        await this.listenLocal(factory, port);
        return port;
      } catch (err) {
        lastError = err as Error;
        const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
        if (port === preferred) this.issues.push({ port, code });
        if (code !== "EACCES" && code !== "EADDRINUSE" && code !== "EPERM") break;
      }
    }
    throw lastError ?? new Error("listen failed");
  }

  /**
   * Listen so only this machine can connect. Loopback addresses come first. macOS
   * lets a normal user bind ports below 1024 only on the wildcard address, so on
   * EACCES there the proxy binds the wildcard and drops peers from other machines.
   */
  private async listenLocal(factory: () => net.Server, port: number): Promise<void> {
    try {
      await this.listenOn(factory, port, LOOPBACKS.map((host) => ({ host, ipv6Only: host === "::1" })), false);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EACCES" || process.platform !== "darwin") throw err;
      try {
        await this.listenOn(factory, port, [{ host: "::", ipv6Only: false }], true);
      } catch (wildErr) {
        // The wildcard is refused when another program holds the loopback address.
        // Report that conflict instead of the original permission error.
        throw (wildErr as NodeJS.ErrnoException).code === "EADDRINUSE" ? wildErr : err;
      }
    }
  }

  private async listenOn(
    factory: () => net.Server,
    port: number,
    binds: { host: string; ipv6Only: boolean }[],
    loopbackOnly: boolean
  ): Promise<void> {
    const started: net.Server[] = [];
    for (const { host, ipv6Only } of binds) {
      const server = factory();
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen({ host, port, ipv6Only }, () => {
            server.off("error", reject);
            resolve();
          });
        });
        started.push(server);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        // A machine without IPv6 loopback is fine as long as IPv4 works.
        if (host === "::1" && (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT")) continue;
        await Promise.all(started.map((s) => new Promise((r) => s.close(r))));
        throw err;
      }
    }
    for (const server of started) {
      server.on("connection", (socket: net.Socket) => {
        if (loopbackOnly && !isLoopback(socket.remoteAddress)) {
          socket.destroy();
          return;
        }
        this.sockets.add(socket);
        socket.on("close", () => this.sockets.delete(socket));
        socket.on("error", () => socket.destroy());
      });
      server.on("error", (err) => this.hooks.onError?.(`Proxy error: ${err.message}`));
    }
    this.servers.push(...started);
  }

  private createHttpServer(): net.Server {
    const server = http.createServer((req, res) => {
      const opts = this.options!;
      const authority = requestHost(req);
      const hostname = hostnameOf(authority);
      if (opts.tls && opts.redirectToHttps && this.bound.httpsPort && this.hooks.resolve(hostname)) {
        const port = this.bound.httpsPort === 443 ? "" : `:${this.bound.httpsPort}`;
        res.writeHead(307, { location: `https://${hostname}${port}${req.url ?? "/"}` });
        res.end();
        return;
      }
      this.handleRequest(req, res, "http");
    });
    server.on("upgrade", (req, socket, head) => this.handleUpgrade(req, socket as net.Socket, head, "http"));
    return server;
  }

  private createHttpsServer(): net.Server {
    const ca = this.hooks.ca;
    const fallback = ca.secureContext("localhost");
    const server = http2.createSecureServer({
      allowHTTP1: true,
      SNICallback: (servername, cb) => {
        try {
          const name = servername.toLowerCase();
          // Only issue certificates for names Lokal routes, never for arbitrary SNI values.
          cb(null, this.hooks.resolve(name) ? ca.secureContext(name) : fallback);
        } catch (err) {
          cb(err as Error);
        }
      },
      ...ca.credentials("localhost"),
      ...({ streamResetBurst: 10000, streamResetRate: 100 } as Record<string, unknown>),
    });
    server.on("sessionError", () => {});
    server.on("request", (req: http2.Http2ServerRequest, res: http2.Http2ServerResponse) => {
      req.stream?.on("error", () => {});
      this.handleRequest(req as unknown as http.IncomingMessage, res as unknown as http.ServerResponse, "https");
    });
    // WebSockets arrive over HTTP/1.1: without SETTINGS_ENABLE_CONNECT_PROTOCOL,
    // browsers open a separate HTTP/1.1 connection for them.
    server.on("upgrade", (req: http.IncomingMessage, socket: net.Socket, head: Buffer) =>
      this.handleUpgrade(req, socket, head, "https")
    );
    return server as unknown as net.Server;
  }

  private notFound(hostname: string): string {
    const routes = this.hooks.routes();
    const scheme = this.bound.httpsPort ? "https" : "http";
    const port = scheme === "https" ? this.bound.httpsPort : this.bound.httpPort;
    const suffix = port === 443 || port === 80 ? "" : `:${port}`;
    return errorPage({
      title: "No project for this domain",
      message: `Lokal has no project routed to <code>${escapeHtml(hostname || "(no host)")}</code>.`,
      links: routes.map(({ domain, route }) => ({
        href: `${scheme}://${domain}${suffix}/`,
        label: domain,
        detail: `${route.name} → :${route.port}`,
      })),
    });
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse, proto: "http" | "https"): void {
    const hostname = hostnameOf(requestHost(req));
    const route = this.hooks.resolve(hostname);
    if (!route) {
      sendPage(res, 404, this.notFound(hostname));
      return;
    }

    const proxyReq = http.request({
      method: req.method,
      path: req.url,
      headers: upstreamHeaders(req, route, proto, false),
      createConnection: ((_opts: unknown, cb: (err: Error | null, s?: net.Socket) => void) => {
        connectLoopback(route.port, cb);
        return undefined;
      }) as unknown as http.RequestOptions["createConnection"],
    });

    proxyReq.on("response", (upstream) => {
      if (res.writableEnded || res.destroyed) {
        upstream.destroy();
        return;
      }
      const status = upstream.statusCode ?? 502;
      // HTTP/2 has no reason phrase; passing one makes Node warn.
      if (req.httpVersionMajor >= 2) res.writeHead(status, responseHeaders(upstream));
      else res.writeHead(status, upstream.statusMessage, responseHeaders(upstream));
      upstream.pipe(res);
      upstream.on("error", () => res.destroy());
    });

    proxyReq.on("error", (err) => {
      if (res.destroyed || res.writableEnded) return;
      const code = (err as NodeJS.ErrnoException).code;
      const down = code === "ECONNREFUSED" || err.message === "connect timeout";
      sendPage(
        res,
        502,
        errorPage({
          title: down ? `${route.name} is not running` : "Bad gateway",
          message: down
            ? `Nothing is listening on port <code>${route.port}</code>. ${
                route.managed ? "Start the dev server from Lokal." : "Start your dev server on that port."
              } This page reloads automatically.`
            : `The dev server on port <code>${route.port}</code> failed: ${escapeHtml(err.message)}`,
          autoReload: down,
        })
      );
    });

    res.on("close", () => {
      if (!res.writableFinished) proxyReq.destroy();
    });
    req.pipe(proxyReq);
  }

  private handleUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer, proto: "http" | "https"): void {
    socket.on("error", () => socket.destroy());
    const hostname = hostnameOf(requestHost(req));
    const route = this.hooks.resolve(hostname);
    if (!route) {
      writeRawResponse(socket, 404, `No project routed to ${hostname}`);
      return;
    }
    connectLoopback(route.port, (err, upstream) => {
      if (err || !upstream) {
        writeRawResponse(socket, 502, `${route.name} is not running on port ${route.port}`);
        return;
      }
      const headers = upstreamHeaders(req, route, proto, true);
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (const [name, value] of Object.entries(headers)) {
        for (const v of Array.isArray(value) ? value : [value]) raw += `${name}: ${v}\r\n`;
      }
      upstream.write(raw + "\r\n");
      if (head?.length) upstream.write(head);
      upstream.on("error", () => socket.destroy());
      socket.on("close", () => upstream.destroy());
      upstream.on("close", () => socket.destroy());
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
