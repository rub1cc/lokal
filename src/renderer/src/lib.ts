import type { AppState, Project } from "@shared/types";

export const api = window.lokal;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

export function projectUrl(state: AppState, project: Project, domain = project.domains[0]): string {
  const { proxy } = state;
  if (proxy.tls && proxy.httpsPort) {
    return `https://${domain}${proxy.httpsPort === 443 ? "" : `:${proxy.httpsPort}`}`;
  }
  return `http://${domain}${!proxy.httpPort || proxy.httpPort === 80 ? "" : `:${proxy.httpPort}`}`;
}

export function formatUptime(since?: number): string {
  if (!since) return "";
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
