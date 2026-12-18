import { execFile } from "node:child_process";
import * as os from "node:os";

let cached: Promise<NodeJS.ProcessEnv> | null = null;

/**
 * The environment of the user's login shell. Apps opened from Finder or a desktop
 * launcher get a minimal PATH, which would hide node, npm, pnpm and version managers.
 */
export function shellEnv(): Promise<NodeJS.ProcessEnv> {
  if (cached) return cached;
  cached = resolveShellEnv();
  return cached;
}

function resolveShellEnv(): Promise<NodeJS.ProcessEnv> {
  if (process.platform === "win32") return Promise.resolve({ ...process.env });
  const shell = process.env.SHELL || os.userInfo().shell || "/bin/zsh";
  const marker = "__LOKAL_ENV__";
  const script = `printf '${marker}'; command env; printf '${marker}'`;

  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", script],
      { timeout: 10_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, DISABLE_AUTO_UPDATE: "true" } },
      (error, stdout) => {
        const parts = String(stdout ?? "").split(marker);
        if (error && parts.length < 3) {
          resolve(withFallbackPath({ ...process.env }));
          return;
        }
        const env: NodeJS.ProcessEnv = {};
        for (const line of parts[1].split("\n")) {
          const eq = line.indexOf("=");
          if (eq > 0) env[line.slice(0, eq)] = line.slice(eq + 1);
        }
        // Electron sets these for itself; a dev server must not inherit them.
        delete env.ELECTRON_RUN_AS_NODE;
        delete env.ELECTRON_NO_ATTACH_CONSOLE;
        resolve(withFallbackPath({ ...process.env, ...env }));
      }
    );
  });
}

function withFallbackPath(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", `${os.homedir()}/.bun/bin`, `${os.homedir()}/.local/bin`];
  const parts = (env.PATH ?? "").split(":").filter(Boolean);
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
  return { ...env, PATH: parts.join(":") };
}
