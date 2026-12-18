import * as fs from "node:fs";
import * as path from "node:path";
import type { Project, Settings } from "@shared/types";

export interface StoredConfig {
  version: 1;
  projects: Project[];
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
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<StoredConfig>;
      return {
        version: 1,
        projects: Array.isArray(raw.projects) ? raw.projects.map(normalizeProject) : [],
        settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
      };
    } catch {
      return { version: 1, projects: [], settings: { ...DEFAULT_SETTINGS } };
    }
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

  get settings(): Settings {
    return this.data.settings;
  }

  upsertProject(project: Project): void {
    const index = this.data.projects.findIndex((p) => p.id === project.id);
    if (index === -1) this.data.projects.push(project);
    else this.data.projects[index] = project;
    this.save();
  }

  deleteProject(id: string): void {
    this.data.projects = this.data.projects.filter((p) => p.id !== id);
    this.save();
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }
}

function normalizeProject(p: Partial<Project>): Project {
  return {
    id: String(p.id),
    name: p.name ?? "untitled",
    domains: Array.isArray(p.domains) ? p.domains : [],
    port: Number(p.port) || 3000,
    cwd: p.cwd ?? "",
    command: p.command ?? "",
    env: p.env ?? {},
    rewriteHost: Boolean(p.rewriteHost),
    autoStart: Boolean(p.autoStart),
  };
}
