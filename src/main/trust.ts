import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { run, runElevated, shellQuote } from "./elevate";
import type { CertificateAuthority } from "./certs";

const LINUX_TARGETS = [
  { dir: "/usr/local/share/ca-certificates", file: "lokal-ca.crt", update: "update-ca-certificates" },
  { dir: "/etc/pki/ca-trust/source/anchors", file: "lokal-ca.pem", update: "update-ca-trust extract" },
  { dir: "/etc/ca-certificates/trust-source/anchors", file: "lokal-ca.crt", update: "trust extract-compat" },
];

const NSS_DBS = [
  path.join(os.homedir(), ".pki", "nssdb"),
  path.join(os.homedir(), ".local", "share", "pki", "nssdb"),
];

export async function isCaTrusted(ca: CertificateAuthority): Promise<boolean> {
  switch (process.platform) {
    case "darwin": {
      const result = await run("security", ["verify-cert", "-c", ca.caCertPath, "-p", "ssl", "-L", "-q"]);
      return result.code === 0;
    }
    case "win32": {
      const result = await run("certutil", ["-user", "-verifystore", "Root", ca.caSha1]);
      return result.code === 0;
    }
    default: {
      const pem = ca.caPemText.trim();
      return LINUX_TARGETS.some((t) => {
        try {
          return fs.readFileSync(path.join(t.dir, t.file), "utf8").trim() === pem;
        } catch {
          return false;
        }
      });
    }
  }
}

const LOGIN_KEYCHAIN = path.join(os.homedir(), "Library", "Keychains", "login.keychain-db");
const NSS_NICKNAME = "Lokal Development CA";

/**
 * Take certificates out of the OS trust store. Each entry needs its SHA-1, and on
 * macOS its PEM file, because trust settings are removed by certificate, not by hash.
 * Entries that are not installed are skipped without error.
 */
async function removeFromTrustStore(certs: { sha1: string; pemPath: string }[]): Promise<void> {
  if (certs.length === 0) return;
  switch (process.platform) {
    case "darwin":
      for (const { sha1, pemPath } of certs) {
        // Clear the trust setting first (macOS asks for the password), then the keychain item.
        await run("security", ["remove-trusted-cert", pemPath], 120_000);
        await run("security", ["delete-certificate", "-Z", sha1, LOGIN_KEYCHAIN]);
      }
      return;
    case "win32":
      for (const { sha1 } of certs) {
        // Windows shows a confirmation dialog for each deletion from the Root store.
        await run("certutil", ["-user", "-delstore", "Root", sha1], 120_000);
      }
      return;
    default:
      await untrustLinux();
  }
}

async function untrustLinux(): Promise<void> {
  const installed = LINUX_TARGETS.filter((t) => fs.existsSync(path.join(t.dir, t.file)));
  if (installed.length > 0) {
    const steps = installed.map((t) => `rm -f ${shellQuote(path.join(t.dir, t.file))}`);
    for (const t of installed) {
      if (await hasCommand(t.update.split(" ")[0])) {
        steps.push(t.update === "update-ca-certificates" ? "update-ca-certificates --fresh" : t.update);
      }
    }
    await runElevated(steps.join(" && "));
  }
  if (await hasCommand("certutil")) {
    for (const db of NSS_DBS.filter((d) => fs.existsSync(d))) {
      await run("certutil", ["-d", `sql:${db}`, "-D", "-n", NSS_NICKNAME]);
    }
  }
}

/** Add the Lokal CA to the OS trust store, then remove any CA it replaced. */
export async function trustCa(ca: CertificateAuthority): Promise<void> {
  await addToTrustStore(ca);
  await removeFromTrustStore(ca.retired.filter((r) => r.sha1 !== ca.caSha1));
  ca.clearRetired();
}

/** Remove the current CA and every CA it replaced from the OS trust store. */
export async function untrustCa(ca: CertificateAuthority): Promise<void> {
  const all = [{ sha1: ca.caSha1, pemPath: ca.caCertPath }, ...ca.retired.filter((r) => r.sha1 !== ca.caSha1)];
  await removeFromTrustStore(all);
  if (await isCaTrusted(ca)) {
    throw new Error("The certificate is still trusted. The removal was cancelled or not permitted.");
  }
}

async function addToTrustStore(ca: CertificateAuthority): Promise<void> {
  switch (process.platform) {
    case "darwin": {
      // The login keychain needs no sudo; macOS asks for the user's password to change trust settings.
      const result = await run(
        "security",
        ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", LOGIN_KEYCHAIN, ca.caCertPath],
        120_000
      );
      if (result.code !== 0) throw new Error(result.stderr.trim() || "security add-trusted-cert failed");
      return;
    }
    case "win32": {
      // Windows shows its own confirmation dialog for the current-user Root store.
      const result = await run("certutil", ["-user", "-addstore", "Root", ca.caCertPath], 120_000);
      if (result.code !== 0) throw new Error(result.stdout.trim() || "certutil failed");
      return;
    }
    default:
      await trustLinux(ca);
  }
}

async function hasCommand(name: string): Promise<boolean> {
  return (await run("sh", ["-c", `command -v ${name}`])).code === 0;
}

async function trustLinux(ca: CertificateAuthority): Promise<void> {
  let target: (typeof LINUX_TARGETS)[number] | undefined;
  for (const t of LINUX_TARGETS) {
    if (fs.existsSync(t.dir) && (await hasCommand(t.update.split(" ")[0]))) {
      target = t;
      break;
    }
  }
  if (!target) {
    throw new Error(
      `No supported trust store found. Add ${ca.caCertPath} to your system CA bundle manually.`
    );
  }
  const dest = path.join(target.dir, target.file);
  await runElevated(`cp ${shellQuote(ca.caCertPath)} ${shellQuote(dest)} && ${target.update}`);

  // Chrome and Chromium on Linux read the user's NSS database, not the system bundle.
  if (await hasCommand("certutil")) {
    for (const db of NSS_DBS.filter((d) => fs.existsSync(d))) {
      await run("certutil", ["-d", `sql:${db}`, "-D", "-n", NSS_NICKNAME]);
      await run("certutil", ["-d", `sql:${db}`, "-A", "-t", "C,,", "-n", NSS_NICKNAME, "-i", ca.caCertPath]);
    }
  }
}
