import * as fs from "node:fs";
import * as http from "node:http";
import * as http2 from "node:http2";
import * as https from "node:https";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { CertificateAuthority } from "../src/main/certs";
import { ProxyServer, type Route } from "../src/main/proxy";

const basePort = 41000 + Math.floor(Math.random() * 5000);
const HTTP_PORT = basePort;
const HTTPS_PORT = basePort + 1;

let upstream: http.Server;
let upstreamPort: number;
let ca: CertificateAuthority;
let proxy: ProxyServer;
const routes = new Map<string, Route>();

function request(
  mod: typeof http | typeof https,
  port: number,
  host: string,
  urlPath = "/",
  extra: https.RequestOptions = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = mod.request(
      { host: "127.0.0.1", port, path: urlPath, headers: { host }, servername: host.split(":")[0], ...extra },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    res.setHeader("set-cookie", ["a=1", "b=2"]);
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        host: req.headers.host,
        forwardedHost: req.headers["x-forwarded-host"],
        forwardedProto: req.headers["x-forwarded-proto"],
        url: req.url,
      })
    );
  });
  const wss = new WebSocketServer({ server: upstream });
  wss.on("connection", (socket) => socket.on("message", (m) => socket.send(`echo:${m}`)));
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  upstreamPort = (upstream.address() as AddressInfo).port;

  routes.set("app.test", { projectId: "1", name: "app", port: upstreamPort, rewriteHost: false, managed: true });
  routes.set("project1.com", { projectId: "2", name: "p1", port: upstreamPort, rewriteHost: true, managed: false });
  routes.set("down.test", { projectId: "3", name: "down", port: 1, rewriteHost: false, managed: true });

  ca = new CertificateAuthority(fs.mkdtempSync(path.join(os.tmpdir(), "lokal-ca-")));
  proxy = new ProxyServer({
    ca,
    resolve: (h) => routes.get(h),
    routes: () => [...routes].map(([domain, route]) => ({ domain, route })),
  });
  const bound = await proxy.start({ tls: true, httpPort: HTTP_PORT, httpsPort: HTTPS_PORT, redirectToHttps: true });
  expect(bound).toEqual({ httpPort: HTTP_PORT, httpsPort: HTTPS_PORT });
});

afterAll(async () => {
  await proxy?.stop();
  upstream?.close();
});

describe("proxy", () => {
  it("serves HTTPS with a per-domain certificate signed by the local CA", async () => {
    const res = await request(https, HTTPS_PORT, `app.test:${HTTPS_PORT}`, "/hello?x=1", { ca: ca.caPemText });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      host: `app.test:${HTTPS_PORT}`,
      forwardedHost: `app.test:${HTTPS_PORT}`,
      forwardedProto: "https",
      url: "/hello?x=1",
    });
    expect(res.headers["set-cookie"]).toEqual(["a=1", "b=2"]);
  });

  it("routes arbitrary domains like project1.com and rewrites Host when asked", async () => {
    const res = await request(https, HTTPS_PORT, "project1.com", "/", { ca: ca.caPemText });
    expect(JSON.parse(res.body).host).toBe(`localhost:${upstreamPort}`);
  });

  it("speaks HTTP/2", async () => {
    const session = http2.connect(`https://127.0.0.1:${HTTPS_PORT}`, { ca: ca.caPemText, servername: "app.test" });
    const body = await new Promise<string>((resolve, reject) => {
      const stream = session.request({ ":path": "/h2", ":authority": "app.test" });
      let data = "";
      stream.on("data", (c) => (data += c));
      stream.on("end", () => resolve(data));
      stream.on("error", reject);
    });
    session.close();
    expect(JSON.parse(body)).toMatchObject({ host: "app.test", url: "/h2" });
  });

  it("redirects HTTP to HTTPS for routed domains", async () => {
    const res = await request(http, HTTP_PORT, "app.test", "/path?q=1");
    expect(res.status).toBe(307);
    expect(res.headers.location).toBe(`https://app.test:${HTTPS_PORT}/path?q=1`);
  });

  it("proxies WebSockets (HMR) over TLS", async () => {
    const ws = new WebSocket(`wss://127.0.0.1:${HTTPS_PORT}/_hmr`, {
      ca: ca.caPemText,
      servername: "app.test",
      headers: { host: "app.test" },
    } as WebSocket.ClientOptions);
    const reply = await new Promise<string>((resolve, reject) => {
      ws.on("open", () => ws.send("ping"));
      ws.on("message", (m) => resolve(String(m)));
      ws.on("error", reject);
    });
    ws.close();
    expect(reply).toBe("echo:ping");
  });

  it("shows a 404 page listing projects for unknown hosts", async () => {
    const res = await request(https, HTTPS_PORT, "nope.test", "/", { ca: ca.caPemText, rejectUnauthorized: false });
    expect(res.status).toBe(404);
    expect(res.body).toContain("No project for this domain");
    expect(res.body).toContain("app.test");
  });

  it("does not issue certificates for unrouted names", async () => {
    await expect(request(https, HTTPS_PORT, "google.com", "/", { ca: ca.caPemText })).rejects.toThrow(/altnames|certificate/i);
  });

  it("shows an auto-reloading 502 page when the dev server is down", async () => {
    const res = await request(https, HTTPS_PORT, "down.test", "/", { ca: ca.caPemText });
    expect(res.status).toBe(502);
    expect(res.body).toContain("down is not running");
    expect(res.body).toContain("location.reload");
  });
});
