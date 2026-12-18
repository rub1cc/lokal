import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectDetection } from "@shared/types";

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** Frameworks that ignore PORT and need a CLI flag. Matched against the dev script. */
const PORT_FLAG_FRAMEWORKS: { pattern: RegExp; name: string; flag: string }[] = [
  { pattern: /\bastro\b/, name: "Astro", flag: "--port {port}" },
  { pattern: /\bng\s+serve\b/, name: "Angular", flag: "--port {port}" },
  { pattern: /\breact-router\s+dev\b/, name: "React Router", flag: "--port {port} --strictPort" },
  { pattern: /\bvinxi\b/, name: "SolidStart", flag: "--port {port}" },
  { pattern: /\bvite\b/, name: "Vite", flag: "--port {port} --strictPort" },
];

const ENV_PORT_FRAMEWORKS: { pattern: RegExp; name: string }[] = [
  { pattern: /\bnext\b/, name: "Next.js" },
  { pattern: /\bnuxi?\b/, name: "Nuxt" },
  { pattern: /\breact-scripts\b/, name: "Create React App" },
  { pattern: /\bremix\b/, name: "Remix" },
  { pattern: /\bwrangler\b/, name: "Wrangler" },
];

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/^@[^/]+\//, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "app"
  );
}

function packageManager(dir: string, pkg: Record<string, unknown>): PackageManager {
  const declared = String(pkg.packageManager ?? "").split("@")[0];
  if (declared === "pnpm" || declared === "yarn" || declared === "bun" || declared === "npm") return declared;
  if (fs.existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(dir, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(dir, "bun.lock")) || fs.existsSync(path.join(dir, "bun.lockb"))) return "bun";
  return "npm";
}

function runScript(pm: PackageManager, script: string, args: string): string {
  const base = pm === "npm" ? `npm run ${script}` : pm === "bun" ? `bun run ${script}` : `${pm} ${script}`;
  if (!args) return base;
  return pm === "npm" ? `${base} -- ${args}` : `${base} ${args}`;
}

export function detectProject(dir: string): ProjectDetection {
  const folder = path.basename(dir);
  const has = (file: string) => fs.existsSync(path.join(dir, file));

  let pkg: Record<string, unknown> | null = null;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    pkg = null;
  }

  if (pkg) {
    const name = slugify(String(pkg.name ?? folder));
    const scripts = (pkg.scripts ?? {}) as Record<string, string>;
    const scriptName = ["dev", "start", "serve", "develop"].find((s) => scripts[s]);
    const pm = packageManager(dir, pkg);
    if (!scriptName) return { name, domain: `${name}.test`, command: "" };
    const script = scripts[scriptName];

    const flagged = PORT_FLAG_FRAMEWORKS.find((f) => f.pattern.test(script));
    if (flagged) {
      return { name, domain: `${name}.test`, command: runScript(pm, scriptName, flagged.flag), framework: flagged.name };
    }
    const envBased = ENV_PORT_FRAMEWORKS.find((f) => f.pattern.test(script));
    return { name, domain: `${name}.test`, command: runScript(pm, scriptName, ""), framework: envBased?.name };
  }

  const name = slugify(folder);
  const base = { name, domain: `${name}.test` };
  if (has("manage.py")) return { ...base, command: "python manage.py runserver {port}", framework: "Django" };
  if (has("artisan")) return { ...base, command: "php artisan serve --port={port}", framework: "Laravel" };
  if (has("bin/rails")) return { ...base, command: "bin/rails server -p {port}", framework: "Rails" };
  if (has("go.mod")) return { ...base, command: "go run .", framework: "Go" };
  if (has("Cargo.toml")) return { ...base, command: "cargo run", framework: "Rust" };
  return { ...base, command: "" };
}
