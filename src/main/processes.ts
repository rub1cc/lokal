import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import type { LogLine, Project, ProjectRuntime } from "@shared/types";
import { run } from "./elevate";
import { isPortReachable } from "./proxy";
import { shellEnv } from "./shell-env";

const MAX_LOG_LINES = 3000;
const STOP_GRACE_MS = 5000;

interface Managed {
  child: ChildProcess;
  stopping: boolean;
  partial: { stdout: string; stderr: string };
}

export declare interface ProcessManager {
  on(event: "log", listener: (line: LogLine) => void): this;
  on(event: "change", listener: () => void): this;
}

export class ProcessManager extends EventEmitter {
  private managed = new Map<string, Managed>();
  private runtime = new Map<string, ProjectRuntime>();
  private logs = new Map<string, LogLine[]>();

  getRuntime(id: string): ProjectRuntime {
    return this.runtime.get(id) ?? { id, status: "stopped", reachable: false };
  }

  allRuntime(ids: string[]): Record<string, ProjectRuntime> {
    return Object.fromEntries(ids.map((id) => [id, this.getRuntime(id)]));
  }

  getLogs(id: string): LogLine[] {
    return this.logs.get(id) ?? [];
  }

  clearLogs(id: string): void {
    this.logs.delete(id);
  }

  isRunning(id: string): boolean {
    return this.managed.has(id);
  }

  private setRuntime(id: string, patch: Partial<ProjectRuntime>): void {
    const next = { ...this.getRuntime(id), ...patch, id };
    this.runtime.set(id, next);
    this.emit("change");
  }

  /** Record that a forward-only project's port is (or is not) answering. */
  setReachable(id: string, reachable: boolean): void {
    if (this.getRuntime(id).reachable !== reachable) this.setRuntime(id, { reachable });
  }

  private log(projectId: string, stream: LogLine["stream"], text: string): void {
    const line: LogLine = { projectId, stream, text, time: Date.now() };
    let list = this.logs.get(projectId);
    if (!list) this.logs.set(projectId, (list = []));
    list.push(line);
    if (list.length > MAX_LOG_LINES) list.splice(0, list.length - MAX_LOG_LINES);
    this.emit("log", line);
  }

  private pipe(projectId: string, managed: Managed, stream: "stdout" | "stderr", chunk: Buffer): void {
    const text = managed.partial[stream] + chunk.toString("utf8");
    const lines = text.split(/\r?\n/);
    managed.partial[stream] = lines.pop() ?? "";
    for (const line of lines) this.log(projectId, stream, line);
  }

  async start(project: Project, publicUrl: string): Promise<void> {
    if (!project.command.trim()) throw new Error("This project has no start command (forward-only).");
    if (this.managed.has(project.id)) return;
    if (project.cwd && !fs.existsSync(project.cwd)) throw new Error(`Folder not found: ${project.cwd}`);
    if (await isPortReachable(project.port)) {
      throw new Error(
        `Port ${project.port} is already in use. Stop whatever is using it, or change this project's port.`
      );
    }

    const command = project.command.replaceAll("{port}", String(project.port));
    const env: NodeJS.ProcessEnv = {
      ...(await shellEnv()),
      ...project.env,
      PORT: String(project.port),
      LOKAL_URL: publicUrl,
      // Vite (and tools built on it) reject unknown Host headers unless allowed.
      __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: project.domains.join(","),
    };

    this.log(project.id, "system", `$ ${command}`);
    const child = spawn(command, {
      cwd: project.cwd || undefined,
      env,
      shell: true,
      // Own process group on POSIX so stop() can signal the whole tree.
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const managed: Managed = { child, stopping: false, partial: { stdout: "", stderr: "" } };
    this.managed.set(project.id, managed);
    this.setRuntime(project.id, {
      status: "starting",
      pid: child.pid,
      exitCode: undefined,
      startedAt: Date.now(),
      reachable: false,
    });

    child.stdout?.on("data", (c: Buffer) => this.pipe(project.id, managed, "stdout", c));
    child.stderr?.on("data", (c: Buffer) => this.pipe(project.id, managed, "stderr", c));
    child.on("error", (err) => this.log(project.id, "system", `Failed to start: ${err.message}`));
    child.on("exit", (code, signal) => {
      for (const s of ["stdout", "stderr"] as const) {
        if (managed.partial[s]) this.log(project.id, s, managed.partial[s]);
      }
      this.managed.delete(project.id);
      const crashed = !managed.stopping && code !== 0;
      this.log(project.id, "system", `Process exited (${signal ?? `code ${code}`})`);
      this.setRuntime(project.id, {
        status: crashed ? "crashed" : "stopped",
        pid: undefined,
        exitCode: code,
        reachable: false,
      });
    });

    void this.waitUntilReady(project.id, project.port, managed);
  }

  private async waitUntilReady(id: string, port: number, managed: Managed): Promise<void> {
    while (this.managed.get(id) === managed && !managed.stopping) {
      if (await isPortReachable(port, 500)) {
        if (this.managed.get(id) === managed && !managed.stopping) {
          this.setRuntime(id, { status: "running", reachable: true });
          this.log(id, "system", `Ready on port ${port}`);
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  async stop(id: string): Promise<void> {
    const managed = this.managed.get(id);
    if (!managed) return;
    managed.stopping = true;
    this.setRuntime(id, { status: "stopping" });
    const exited = new Promise<void>((resolve) => managed.child.once("exit", () => resolve()));
    await killTree(managed.child, "SIGTERM");
    const timer = setTimeout(() => void killTree(managed.child, "SIGKILL"), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.managed.keys()].map((id) => this.stop(id)));
  }

  /** Synchronous best-effort kill, for process exit paths that cannot await. */
  killAllSync(): void {
    for (const { child } of this.managed.values()) {
      if (!child.pid) continue;
      try {
        if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        else process.kill(-child.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    }
  }
}

async function killTree(child: ChildProcess, signal: NodeJS.Signals): Promise<void> {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    await run("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}
