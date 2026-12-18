import { describe, expect, it } from "vitest";
import { appDomains, baseDomain, joinDomain, migrateV1, slugLabel } from "@shared/model";
import type { App, Project } from "@shared/types";

const project: Project = { id: "p1", name: "project1", domain: "project1.com" };
const app = (over: Partial<App>): App => ({
  id: "a",
  projectId: "p1",
  name: "web",
  subdomain: "web",
  aliases: [],
  port: 4000,
  autoPort: true,
  cwd: "",
  command: "",
  env: {},
  rewriteHost: false,
  autoStart: false,
  ...over,
});

describe("app domains", () => {
  it("puts {name} in front of the project domain", () => {
    expect(joinDomain("api", "project1.com")).toBe("api.project1.com");
    expect(joinDomain("v2.api", "project1.com")).toBe("v2.api.project1.com");
  });

  it("uses the bare project domain when the subdomain is empty", () => {
    expect(appDomains(app({ subdomain: "" }), project)).toEqual(["project1.com"]);
  });

  it("adds aliases after the primary domain, without duplicates", () => {
    expect(appDomains(app({ subdomain: "", aliases: ["www.project1.com", "project1.com"] }), project)).toEqual([
      "project1.com",
      "www.project1.com",
    ]);
  });

  it("follows the project when its domain changes", () => {
    const moved = { ...project, domain: "project1.test" };
    expect(appDomains(app({ subdomain: "api" }), moved)).toEqual(["api.project1.test"]);
  });

  it("slugs names into DNS labels", () => {
    expect(slugLabel("My Shop!")).toBe("my-shop");
    expect(slugLabel("@acme/Admin")).toBe("admin");
  });

  it("finds the base domain", () => {
    expect(baseDomain("api.shop.test")).toBe("shop.test");
    expect(baseDomain("shop.test")).toBe("shop.test");
  });
});

describe("migration from 0.1 config", () => {
  let n = 0;
  const id = () => `new${++n}`;

  it("groups routes by base domain into projects with subdomain apps", () => {
    const { projects, apps } = migrateV1(
      [
        { id: "x", name: "project1", domains: ["project1.com", "www.project1.com"], port: 3101, command: "node server.js", cwd: "/p1", autoStart: true },
        { id: "y", name: "api", domains: ["api.project1.com"], port: 3102 },
        { id: "z", name: "Artifact", domains: ["artifact.lokal"], port: 4747 },
      ],
      id
    );
    expect(projects.map((p) => [p.name, p.domain])).toEqual([
      ["project1", "project1.com"],
      ["Artifact", "artifact.lokal"],
    ]);
    const [web, api, artifact] = apps;
    expect(web).toMatchObject({ id: "x", subdomain: "", aliases: ["www.project1.com"], port: 3101, autoPort: false, command: "node server.js", autoStart: true });
    expect(api).toMatchObject({ id: "y", subdomain: "api", projectId: web.projectId });
    expect(artifact).toMatchObject({ id: "z", subdomain: "", projectId: projects[1].id });
    // Every old hostname is still served.
    expect(appDomains(web, projects[0])).toEqual(["project1.com", "www.project1.com"]);
    expect(appDomains(api, projects[0])).toEqual(["api.project1.com"]);
  });

  it("names a project after its base when no route sits on the bare domain", () => {
    const { projects } = migrateV1([{ id: "a", name: "admin", domains: ["admin.shop.test"], port: 1 }], id);
    expect(projects[0]).toMatchObject({ name: "shop", domain: "shop.test" });
  });
});
