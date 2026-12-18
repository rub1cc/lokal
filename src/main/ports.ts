import * as net from "node:net";
import type { ListeningPort } from "@shared/types";
import { run } from "./elevate";

/** Processes that usually are dev servers, listed first in scan results. */
const DEV_COMMANDS = /^(node|bun|deno|python\d*|ruby|php|java|go|cargo|dotnet|uvicorn|gunicorn|rails|next-server|vite|esbuild|docker|com\.docker|beam|elixir)\b/i;

export function parseLsof(output: string): ListeningPort[] {
  const result = new Map<number, ListeningPort>();
  let pid: number | undefined;
  let command: string | undefined;
  for (const line of output.split("\n")) {
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") pid = Number(value);
    else if (tag === "c") command = value;
    else if (tag === "n") {
      const port = Number(value.slice(value.lastIndexOf(":") + 1));
      const host = value.slice(0, value.lastIndexOf(":"));
      if (!Number.isFinite(port) || !isLocalBind(host)) continue;
      if (!result.has(port)) result.set(port, { port, pid, command });
    }
  }
  return [...result.values()];
}

export function parseNetstat(output: string, names: Map<number, string>): ListeningPort[] {
  const result = new Map<number, ListeningPort>();
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== "TCP" || cols[3] !== "LISTENING") continue;
    const local = cols[1];
    const port = Number(local.slice(local.lastIndexOf(":") + 1));
    const host = local.slice(0, local.lastIndexOf(":"));
    const pid = Number(cols[4]);
    if (!Number.isFinite(port) || !isLocalBind(host)) continue;
    if (!result.has(port)) result.set(port, { port, pid, command: names.get(pid) });
  }
  return [...result.values()];
}

function isLocalBind(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "");
  return ["*", "0.0.0.0", "::", "127.0.0.1", "::1", "localhost"].includes(h) || h.startsWith("127.");
}

async function scanWindows(): Promise<ListeningPort[]> {
  const [netstat, tasklist] = await Promise.all([
    run("netstat", ["-ano", "-p", "TCP"]),
    run("tasklist", ["/FO", "CSV", "/NH"]),
  ]);
  const names = new Map<number, string>();
  for (const line of tasklist.stdout.split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (m) names.set(Number(m[2]), m[1].replace(/\.exe$/i, ""));
  }
  return parseNetstat(netstat.stdout, names);
}

async function scanPosix(): Promise<ListeningPort[]> {
  const lsof = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]);
  if (lsof.stdout.trim()) return parseLsof(lsof.stdout);
  // Linux without lsof: ss prints users:(("node",pid=123,fd=20)).
  const ss = await run("ss", ["-ltnpH"]);
  const result: ListeningPort[] = [];
  for (const line of ss.stdout.split("\n")) {
    const cols = line.trim().split(/\s+/);
    const local = cols[3];
    if (!local) continue;
    const port = Number(local.slice(local.lastIndexOf(":") + 1));
    if (!isLocalBind(local.slice(0, local.lastIndexOf(":")))) continue;
    const m = line.match(/\("([^"]+)",pid=(\d+)/);
    if (!result.some((r) => r.port === port)) {
      result.push({ port, command: m?.[1], pid: m ? Number(m[2]) : undefined });
    }
  }
  return result;
}

/** TCP ports this machine listens on locally, dev-server-looking processes first. */
export async function scanListeningPorts(exclude: { ports: number[]; pid: number }): Promise<ListeningPort[]> {
  const ports = process.platform === "win32" ? await scanWindows() : await scanPosix();
  return ports
    .filter((p) => p.port >= 1024 && !exclude.ports.includes(p.port) && p.pid !== exclude.pid)
    .map((p) => ({ ...p, dev: DEV_COMMANDS.test(p.command ?? "") }))
    .sort((a, b) => Number(b.dev) - Number(a.dev) || a.port - b.port);
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1" }, () => server.close(() => resolve(true)));
  });
}

/** A free port in 3000–3999 (then 4000–4999) that no project uses yet. */
export async function suggestPort(taken: number[]): Promise<number> {
  for (let port = 3000; port < 5000; port++) {
    if (taken.includes(port)) continue;
    if (await isPortFree(port)) return port;
  }
  return 5173;
}

/** A short name for a process: the script for interpreters (node portless → "portless"). */
export function processName(command: string): string {
  const args = command.trim().split(/\s+/);
  const base = (s: string) => s.split(/[\\/]/).pop()!.replace(/\.(exe|js|mjs|cjs)$/i, "");
  const first = base(args[0] ?? "");
  if (/^(node|bun|deno|python\d*(\.\d+)?|ruby|php|java)$/i.test(first)) {
    const script = args.slice(1).find((a) => !a.startsWith("-"));
    if (script) return base(script);
  }
  return first;
}

/** PID listening on a local TCP port, from netstat lines (macOS `-anv` or Windows `-ano`). */
export function pidFromNetstat(
  output: string,
  port: number,
  platform: NodeJS.Platform = process.platform
): number | undefined {
  for (const line of output.split(/\r?\n/)) {
    if (!/LISTEN/.test(line)) continue;
    const cols = line.trim().split(/\s+/);
    const local = cols[platform === "win32" ? 1 : 3] ?? "";
    if (!new RegExp(`[.:]${port}$`).test(local)) continue;
    if (platform === "win32") return Number(cols[4]) || undefined;
    // macOS -anv: find the pid column by its header name. "Local Address" and
    // "Foreign Address" are one column each but two words in the header.
    const header = output
      .split("\n")
      .find((l) => l.includes("rhiwat"))
      ?.replace(/(Local|Foreign) Address/g, "$1_Address");
    const pidIndex = header ? header.trim().split(/\s+/).indexOf("pid") : -1;
    const pid = pidIndex >= 0 ? Number(cols[pidIndex]) : NaN;
    if (Number.isFinite(pid) && pid > 0) return pid;
  }
  return undefined;
}

/** Who is listening on a port, as "portless (pid 76375)", or undefined if unknown. */
export async function describePortOwner(port: number): Promise<string | undefined> {
  let pid: number | undefined;
  if (process.platform === "darwin") {
    pid = pidFromNetstat((await run("netstat", ["-anv", "-p", "tcp"])).stdout, port);
  } else if (process.platform === "win32") {
    pid = pidFromNetstat((await run("netstat", ["-ano", "-p", "TCP"])).stdout, port);
  } else {
    const ss = await run("ss", ["-ltnpH", `sport = :${port}`]);
    const m = ss.stdout.match(/\("([^"]+)",pid=(\d+)/);
    if (m) return `${m[1]} (pid ${m[2]})`;
  }
  if (!pid) return undefined;
  if (process.platform === "win32") {
    const list = await run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
    const name = list.stdout.match(/^"([^"]+)"/)?.[1]?.replace(/\.exe$/i, "");
    return `${name ?? "another program"} (pid ${pid})`;
  }
  const ps = await run("ps", ["-o", "command=", "-p", String(pid)]);
  const name = ps.stdout.trim() ? processName(ps.stdout) : "another program";
  return `${name} (pid ${pid})`;
}
