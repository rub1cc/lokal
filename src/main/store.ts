import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { App, Project, Settings } from "@shared/types";
import { migrateV1 } from "@shared/model";

export interface StoredConfig {
  version: 2;
  projects: Project[];
  apps: App[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  tls: true,
  httpPort: 80,
  httpsPort: 443,
  redirectToHttps: true,
  autoSyncHosts: true,
  runInTray: true,
};

export class Store {
  private file: string;
  private data: StoredConfig;

  constructor(dir: string) {
    this.file = path.join(dir, "config.json");
    this.data = this.load();
  }

  private load(): StoredConfig {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return { version: 2, projects: [], apps: [], settings: { ...DEFAULT_SETTINGS } };
    }
    const settings = { ...DEFAULT_SETTINGS, ...((raw.settings as Partial<Settings>) ?? {}) };

    if (raw.version !== 2) {
      // 0.1 stored a flat list of routes as "projects"; group them by base domain.
      const { projects, apps } = migrateV1(Array.isArray(raw.projects) ? raw.projects : [], randomUUID);
      fs.copyFileSync(this.file, `${this.file}.v1.bak`);
      this.data = { version: 2, projects, apps, settings };
      this.save();
      return this.data;
    }
    return {
      version: 2,
      projects: Array.isArray(raw.projects) ? (raw.projects as Project[]) : [],
      apps: Array.isArray(raw.apps) ? (raw.apps as Partial<App>[]).map(normalizeApp) : [],
      settings,
    };
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get projects(): Project[] {
    return this.data.projects;
  }

  get apps(): App[] {
    return this.data.apps;
  }

  get settings(): Settings {
    return this.data.settings;
  }

  upsertProject(project: Project): void {
    upsert(this.data.projects, project);
    this.save();
  }

  /** Removes the project and all of its apps. */
  deleteProject(id: string): void {
    this.data.projects = this.data.projects.filter((p) => p.id !== id);
    this.data.apps = this.data.apps.filter((a) => a.projectId !== id);
    this.save();
  }

  upsertApp(app: App): void {
    upsert(this.data.apps, app);
    this.save();
  }

  deleteApp(id: string): void {
    this.data.apps = this.data.apps.filter((a) => a.id !== id);
    this.save();
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }
}

function upsert<T extends { id: string }>(list: T[], item: T): void {
  const index = list.findIndex((x) => x.id === item.id);
  if (index === -1) list.push(item);
  else list[index] = item;
}

function normalizeApp(a: Partial<App>): App {
  return {
    id: String(a.id),
    projectId: String(a.projectId),
    name: a.name ?? "app",
    subdomain: a.subdomain ?? "",
    aliases: Array.isArray(a.aliases) ? a.aliases : [],
    port: Number(a.port) || 4000,
    autoPort: Boolean(a.autoPort),
    cwd: a.cwd ?? "",
    command: a.command ?? "",
    env: a.env ?? {},
    rewriteHost: Boolean(a.rewriteHost),
    autoStart: Boolean(a.autoStart),
  };
}
