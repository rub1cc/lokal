import type { App, AppView, Project } from "./types";

/** A DNS-safe label from any name: "My Shop!" → "my-shop". */
export function slugLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/^@[^/]+\//, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** The full hostname for a subdomain of a project: ("api", "project1.com") → "api.project1.com". */
export function joinDomain(subdomain: string, base: string): string {
  const sub = subdomain.trim().toLowerCase().replace(/\.+$/, "");
  return sub ? `${sub}.${base}` : base;
}

/** Every hostname an app answers on, primary first. */
export function appDomains(app: App, project: Project | undefined): string[] {
  const primary = project ? joinDomain(app.subdomain, project.domain) : app.subdomain;
  return [...new Set([primary, ...app.aliases].filter(Boolean))];
}

export function viewApps(apps: App[], projects: Project[]): AppView[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  return apps.map((a) => ({ ...a, domains: appDomains(a, byId.get(a.projectId)) }));
}

/** The base a hostname belongs to: its last two labels (app.shop.test → shop.test). */
export function baseDomain(domain: string): string {
  const labels = domain.split(".");
  return labels.length <= 2 ? domain : labels.slice(-2).join(".");
}

interface V1Project {
  id: string;
  name: string;
  domains: string[];
  port: number;
  cwd?: string;
  command?: string;
  env?: Record<string, string>;
  rewriteHost?: boolean;
  autoStart?: boolean;
}

/**
 * Convert the 0.1 config (a flat list of "projects", each with full domains) into
 * projects grouped by base domain, each holding apps addressed by subdomain.
 */
export function migrateV1(old: V1Project[], newId: () => string): { projects: Project[]; apps: App[] } {
  const projects = new Map<string, Project>();
  const apps: App[] = [];
  for (const item of old) {
    const primary = item.domains[0];
    if (!primary) continue;
    const base = baseDomain(primary);
    let project = projects.get(base);
    if (!project) {
      // Name the project after the app that lives on the bare domain, if any.
      const owner = old.find((o) => o.domains[0] === base);
      project = { id: newId(), name: owner?.name ?? base.split(".")[0], domain: base };
      projects.set(base, project);
    }
    apps.push({
      id: item.id,
      projectId: project.id,
      name: item.name,
      subdomain: primary === base ? "" : primary.slice(0, -(base.length + 1)),
      aliases: item.domains.slice(1),
      port: item.port,
      autoPort: false,
      cwd: item.cwd ?? "",
      command: item.command ?? "",
      env: item.env ?? {},
      rewriteHost: Boolean(item.rewriteHost),
      autoStart: Boolean(item.autoStart),
    });
  }
  return { projects: [...projects.values()], apps };
}
