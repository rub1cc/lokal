import * as fs from "node:fs";
import * as path from "node:path";
import { runElevated, shellQuote } from "./elevate";

export const HOSTS_PATH =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "drivers", "etc", "hosts")
    : "/etc/hosts";

const START = "# lokal-start (managed by Lokal, do not edit)";
const END = "# lokal-end";
const START_PREFIX = "# lokal-start";
const LOOPBACK = "127.0.0.1";

/** Hostnames listed in the Lokal block of a hosts file. */
export function readManagedDomains(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().startsWith(START_PREFIX));
  if (start === -1) return [];
  const end = lines.findIndex((l, i) => i > start && l.trim() === END);
  if (end === -1) return [];
  const domains: string[] = [];
  for (const line of lines.slice(start + 1, end)) {
    const [, ...names] = line.trim().split(/\s+/);
    if (line.trim().startsWith("#")) continue;
    domains.push(...names);
  }
  return domains;
}

/** Hosts file content with the Lokal block replaced to cover exactly `domains`. */
export function renderHosts(content: string, domains: string[]): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().startsWith(START_PREFIX));
  const end = start === -1 ? -1 : lines.findIndex((l, i) => i > start && l.trim() === END);
  const kept = start !== -1 && end !== -1 ? [...lines.slice(0, start), ...lines.slice(end + 1)] : lines;

  while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
  const unique = [...new Set(domains)].sort();
  if (unique.length > 0) {
    kept.push("", START, ...unique.map((d) => `${LOOPBACK} ${d}`), END);
  }
  return kept.join(eol) + eol;
}

export function readHosts(): string {
  try {
    return fs.readFileSync(HOSTS_PATH, "utf8");
  } catch {
    return "";
  }
}

export function hostsStatus(domains: string[]): { inSync: boolean; missing: string[] } {
  const current = new Set(readManagedDomains(readHosts()));
  const desired = new Set(domains);
  const missing = [...desired].filter((d) => !current.has(d));
  const stale = [...current].filter((d) => !desired.has(d));
  return { inSync: missing.length === 0 && stale.length === 0, missing };
}

/** Write the Lokal block to the hosts file, asking for admin rights. No-op when already in sync. */
export async function syncHosts(domains: string[], scratchDir: string): Promise<boolean> {
  const current = readHosts();
  const next = renderHosts(current, domains);
  if (next === current) return false;

  fs.mkdirSync(scratchDir, { recursive: true });
  const tmp = path.join(scratchDir, "hosts.next");
  fs.writeFileSync(tmp, next);
  const src = shellQuote(tmp);
  const dst = shellQuote(HOSTS_PATH);

  let command: string;
  if (process.platform === "win32") {
    command = `copy /Y ${src} ${dst} && ipconfig /flushdns`;
  } else if (process.platform === "darwin") {
    command = `cp ${src} ${dst} && (dscacheutil -flushcache; killall -HUP mDNSResponder; true)`;
  } else {
    command = `cp ${src} ${dst}`;
  }
  try {
    await runElevated(command);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return true;
}
