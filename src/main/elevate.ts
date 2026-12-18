import { execFile } from "node:child_process";
import * as sudo from "@vscode/sudo-prompt";

/** Run a shell command with administrator rights, showing the OS password/UAC prompt. */
export function runElevated(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    sudo.exec(command, { name: "Lokal" }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr ?? "").trim();
        reject(new Error(detail ? `${error.message}: ${detail}` : error.message));
        return;
      }
      resolve(String(stdout ?? ""));
    });
  });
}

/** Run a program without a shell and resolve with its result, never rejecting. */
export function run(
  file: string,
  args: string[],
  timeout = 15_000
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Quote a path for the shell that runElevated uses on this platform. */
export function shellQuote(value: string): string {
  if (process.platform === "win32") return `"${value.replace(/"/g, '""')}"`;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
