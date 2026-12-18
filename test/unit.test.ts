import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { domainWarning, normalizeDomain, validateDomain } from "@shared/domains";
import { readManagedDomains, renderHosts } from "../src/main/hosts";
import { detectApp } from "../src/main/detect";
import { parseLsof, parseNetstat, pidFromNetstat, processName } from "../src/main/ports";
import { isLoopback } from "../src/main/proxy";

describe("domains", () => {
  it("normalizes pasted URLs", () => {
    expect(normalizeDomain(" https://Project1.COM:443/path ")).toBe("project1.com");
    expect(normalizeDomain("app.test.")).toBe("app.test");
  });

  it("validates hostnames", () => {
    expect(validateDomain("project1.com")).toBeNull();
    expect(validateDomain("api.project1.test")).toBeNull();
    expect(validateDomain("myapp")).toMatch(/needs a dot/);
    expect(validateDomain("localhost")).toMatch(/not localhost/);
    expect(validateDomain("-bad.test")).toMatch(/invalid label/);
    expect(validateDomain("a..test")).toMatch(/invalid label/);
    expect(validateDomain("127.0.0.1")).toMatch(/IP/);
  });

  it("warns about public, mDNS and HSTS TLDs", () => {
    expect(domainWarning("shop.test", true)).toBeNull();
    expect(domainWarning("shop.localhost", true)).toBeNull();
    expect(domainWarning("project1.com", true)).toMatch(/public TLD/);
    expect(domainWarning("shop.local", true)).toMatch(/mDNS/);
    expect(domainWarning("shop.dev", false)).toMatch(/HSTS/);
  });
});

describe("hosts file", () => {
  const base = "127.0.0.1 localhost\n::1 localhost\n";

  it("adds, replaces and removes the managed block", () => {
    const added = renderHosts(base, ["b.test", "a.test", "a.test"]);
    expect(added.startsWith(base)).toBe(true);
    expect(readManagedDomains(added)).toEqual(["a.test", "b.test"]);

    const replaced = renderHosts(added, ["c.test"]);
    expect(readManagedDomains(replaced)).toEqual(["c.test"]);
    expect(replaced.match(/lokal-start/g)).toHaveLength(1);

    expect(renderHosts(replaced, [])).toBe(base);
  });

  it("is idempotent and keeps CRLF line endings", () => {
    const crlf = base.replace(/\n/g, "\r\n");
    const once = renderHosts(crlf, ["x.test"]);
    expect(renderHosts(once, ["x.test"])).toBe(once);
    expect(once.includes("\n") && !/[^\r]\n/.test(once)).toBe(true);
  });

  it("leaves other tools' blocks alone", () => {
    const withPortless = `${base}# portless-start\n127.0.0.1 app.localhost\n# portless-end\n`;
    const next = renderHosts(withPortless, ["a.test"]);
    expect(next).toContain("# portless-start\n127.0.0.1 app.localhost\n# portless-end");
  });
});

describe("project detection", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lokal-detect-"));

  it("adds a port flag for Vite with pnpm", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@acme/Shop", scripts: { dev: "vite" } }));
    fs.writeFileSync(path.join(dir, "pnpm-lock.yaml"), "");
    expect(detectApp(dir)).toEqual({
      name: "shop",
      command: "pnpm dev --port {port} --strictPort",
      framework: "Vite",
    });
  });

  it("relies on PORT for Next.js with npm", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "web", scripts: { dev: "next dev --turbopack" } }));
    expect(detectApp(dir)).toMatchObject({ command: "npm run dev", framework: "Next.js" });
  });

  it("passes npm args after --", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "site", scripts: { dev: "astro dev" } }));
    expect(detectApp(dir).command).toBe("npm run dev -- --port {port}");
  });

  it("detects Django", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "manage.py"), "");
    expect(detectApp(dir).command).toBe("python manage.py runserver {port}");
  });
});

describe("port scan parsing", () => {
  it("parses lsof -F output and skips non-local binds", () => {
    const out = ["p501", "cnode", "n*:3000", "n[::1]:3000", "p777", "cpython3", "n127.0.0.1:8000", "p9", "cfoo", "n192.168.1.5:9000"].join("\n");
    expect(parseLsof(out)).toEqual([
      { port: 3000, pid: 501, command: "node" },
      { port: 8000, pid: 777, command: "python3" },
    ]);
  });

  it("parses netstat -ano output", () => {
    const out = [
      "  Proto  Local Address          Foreign Address        State           PID",
      "  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING       4242",
      "  TCP    [::1]:3000             [::]:0                 LISTENING       100",
      "  TCP    127.0.0.1:5173         127.0.0.1:60000        ESTABLISHED     4242",
    ].join("\r\n");
    expect(parseNetstat(out, new Map([[4242, "node"]]))).toEqual([
      { port: 5173, pid: 4242, command: "node" },
      { port: 3000, pid: 100, command: undefined },
    ]);
  });
});

describe("port owner lookup", () => {
  const mac = [
    "Active Internet connections (including servers)",
    "Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat    pid   epid state  options",
    "tcp4       0      0  127.0.0.1.4430         *.*                    LISTEN                 0            0  131072  131072  111      0 00180 00000106",
    "tcp4       0      0  127.0.0.1.443          *.*                    LISTEN                 0            0  131072  131072  76375      0 00180 00000106",
    "tcp4       0      0  127.0.0.1.443          127.0.0.1.51000        ESTABLISHED            0            0  131072  131072  999      0 00180 00000106",
  ].join("\n");

  it("finds the pid in macOS netstat -anv output", () => {
    expect(pidFromNetstat(mac, 443, "darwin")).toBe(76375);
    expect(pidFromNetstat(mac, 80, "darwin")).toBeUndefined();
  });

  it("finds the pid in Windows netstat -ano output", () => {
    const win = "  TCP    127.0.0.1:443          0.0.0.0:0              LISTENING       4321\r\n";
    expect(pidFromNetstat(win, 443, "win32")).toBe(4321);
  });

  it("names interpreter processes by their script", () => {
    expect(processName("/Users/me/.local/node/26/bin/node /Users/me/.local/bin/portless proxy start")).toBe("portless");
    expect(processName("/usr/sbin/httpd -D FOREGROUND")).toBe("httpd");
    expect(processName("/opt/homebrew/bin/python3.12 -u manage.py runserver")).toBe("manage.py");
  });

  it("accepts only loopback peers", () => {
    for (const a of ["127.0.0.1", "127.8.9.1", "::1", "::ffff:127.0.0.1"]) expect(isLoopback(a)).toBe(true);
    for (const a of ["192.168.1.4", "::ffff:10.0.0.2", "fe80::1", undefined]) expect(isLoopback(a)).toBe(false);
  });
});

describe("process folders", () => {
  it("parses lsof cwd output", async () => {
    const { parseLsofCwd } = await import("../src/main/ports");
    const out = "p101\nfcwd\nn/Users/me/code/shop\np202\nfcwd\nn/srv/api\n";
    expect([...parseLsofCwd(out)]).toEqual([
      [101, "/Users/me/code/shop"],
      [202, "/srv/api"],
    ]);
  });
});
