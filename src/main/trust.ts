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

/** Remove CAs that Lokal replaced, so an old one does not stay trusted forever. */
async function removeRetired(ca: CertificateAuthority): Promise<void> {
  const retired = ca.retiredSha1s.filter((sha1) => sha1 !== ca.caSha1);
  for (const sha1 of retired) {
    if (process.platform === "darwin") {
      const keychain = path.join(os.homedir(), "Library", "Keychains", "login.keychain-db");
      await run("security", ["delete-certificate", "-Z", sha1, keychain]);
    } else if (process.platform === "win32") {
      await run("certutil", ["-user", "-delstore", "Root", sha1], 120_000);
    }
    // Linux: the new CA overwrites the same anchor file, so there is nothing to remove.
  }
  ca.clearRetired();
}

/** Add the Lokal CA to the OS trust store. Shows an OS confirmation or password prompt. */
export async function trustCa(ca: CertificateAuthority): Promise<void> {
  await addToTrustStore(ca);
  await removeRetired(ca);
}

async function addToTrustStore(ca: CertificateAuthority): Promise<void> {
  switch (process.platform) {
    case "darwin": {
      // The login keychain needs no sudo; macOS asks for the user's password to change trust settings.
      const keychain = path.join(os.homedir(), "Library", "Keychains", "login.keychain-db");
      const result = await run(
        "security",
        ["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain, ca.caCertPath],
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
      await run("certutil", ["-d", `sql:${db}`, "-D", "-n", "Lokal Development CA"]);
      await run("certutil", ["-d", `sql:${db}`, "-A", "-t", "C,,", "-n", "Lokal Development CA", "-i", ca.caCertPath]);
    }
  }
}
