import { useEffect, useMemo, useRef, useState } from "react";
import type { AppInput, AppState, ListeningPort } from "@shared/types";
import { domainWarning, normalizeDomain, validateDomain } from "@shared/domains";
import { joinDomain, slugLabel } from "@shared/model";
import type { Notify } from "../App";
import { api, cx } from "../lib";
import { Button, Field, Icon, Toggle } from "../ui";

const NEW_PROJECT = "__new__";

function folderName(dir: string): string | undefined {
  return dir.split(/[\\/]/).filter(Boolean).pop();
}

function envToText(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function textToEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

export interface AppEditorInitial extends AppInput {
  /** The port an existing auto-port app has now, shown as a hint. */
  currentAutoPort?: number;
}

export function AppEditor({
  state,
  initial,
  onClose,
  onSaved,
  notify,
}: {
  state: AppState;
  initial: AppEditorInitial;
  onClose: () => void;
  onSaved: (id: string) => void;
  notify: Notify;
}) {
  const isNew = !initial.id;
  const [projectId, setProjectId] = useState(initial.projectId || state.projects[0]?.id || NEW_PROJECT);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDomain, setNewProjectDomain] = useState("");
  const [name, setName] = useState(initial.name);
  const [subdomain, setSubdomain] = useState(initial.subdomain);
  const [aliasesText, setAliasesText] = useState(initial.aliases.join(", "));
  const [port, setPort] = useState(initial.port === null ? "" : String(initial.port));
  const [cwd, setCwd] = useState(initial.cwd);
  const [command, setCommand] = useState(initial.command);
  const [envText, setEnvText] = useState(envToText(initial.env));
  const [rewriteHost, setRewriteHost] = useState(initial.rewriteHost);
  const [autoStart, setAutoStart] = useState(initial.autoStart);
  const [framework, setFramework] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [servers, setServers] = useState<ListeningPort[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(
    Object.keys(initial.env).length > 0 || initial.rewriteHost || initial.aliases.length > 0
  );
  // Until the user edits it, the subdomain follows the app name.
  const subdomainTouched = useRef(!isNew);
  const projectDomainTouched = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // New apps can start from a dev server that is already running.
  useEffect(() => {
    if (!isNew) return;
    let alive = true;
    void api.scanPorts().then((ports) => alive && setServers(ports.filter((p) => p.dev && !p.appId)));
    return () => {
      alive = false;
    };
  }, [isNew]);

  const pickServer = async (server: ListeningPort) => {
    if (picked === server.port) {
      setPicked(null);
      setPort("");
      return;
    }
    setPicked(server.port);
    setPort(String(server.port));
    // It is already running: forward to it rather than start a second copy.
    setCommand("");
    setAutoStart(false);
    if (!server.cwd) {
      setNameAndSubdomain(server.command ?? `port-${server.port}`);
      return;
    }
    setCwd(server.cwd);
    // The folder names the app better than package.json, which often keeps a template's name.
    // Drop a worktree suffix: "shop.feat-123-checkout" → "shop".
    const folder = folderName(server.cwd)?.split(".")[0];
    setNameAndSubdomain(folder || server.command || `port-${server.port}`);
    setFramework((await api.detectApp(server.cwd)).framework);
  };

  const creatingProject = projectId === NEW_PROJECT;
  const baseDomain = creatingProject
    ? normalizeDomain(newProjectDomain)
    : (state.projects.find((p) => p.id === projectId)?.domain ?? "");
  const primary = baseDomain ? joinDomain(subdomain, baseDomain) : "";
  const aliases = useMemo(() => aliasesText.split(/[\s,]+/).map(normalizeDomain).filter(Boolean), [aliasesText]);
  const allDomains = [primary, ...aliases].filter(Boolean);
  const domainError = allDomains.map(validateDomain).find(Boolean) ?? null;
  const warnings = [
    ...new Set(
      allDomains
        .map((d) => domainWarning(d, state.settings.tls))
        .filter(Boolean)
        .map((w) => w!.replace(/While Lokal routes \S+,/, "While Lokal routes it,"))
    ),
  ];

  const setNameAndSubdomain = (value: string) => {
    setName(value);
    if (!subdomainTouched.current) setSubdomain(slugLabel(value));
  };

  const pickFolder = async () => {
    const dir = await api.pickFolder();
    if (!dir) return;
    setCwd(dir);
    const detected = await api.detectApp(dir);
    setFramework(detected.framework);
    if (!name.trim()) setNameAndSubdomain(detected.name);
    if (!command.trim()) setCommand(detected.command);
  };

  const save = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setSaving(true);
    try {
      let targetProject = projectId;
      if (creatingProject) {
        const created = await api.saveProject({ name: newProjectName, domain: newProjectDomain });
        if (!notify(created) || !created.project) return;
        targetProject = created.project.id;
        setProjectId(targetProject);
      }
      const result = await api.saveApp({
        id: initial.id,
        projectId: targetProject,
        name,
        subdomain,
        aliases,
        port: port.trim() === "" ? null : Number(port),
        cwd,
        command,
        env: textToEnv(envText),
        rewriteHost,
        autoStart,
      });
      if (notify(result) && result.app) onSaved(result.app.id);
    } finally {
      setSaving(false);
    }
  };

  const scheme = state.proxy.tls ? "https" : "http";
  const autoHint =
    initial.currentAutoPort !== undefined && port === "" ? `Auto (now ${initial.currentAutoPort})` : "Auto";

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save} aria-label={isNew ? "New app" : "Edit app"}>
        <header className="modal-head">
          <h2>{isNew ? "New app" : `Edit ${initial.name}`}</h2>
          <Button type="button" variant="ghost" icon="close" onClick={onClose} title="Close" />
        </header>

        <div className="modal-body">
          <Field label="Project">
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.domain}
                </option>
              ))}
              <option value={NEW_PROJECT}>New project…</option>
            </select>
          </Field>
          {creatingProject && (
            <div className="row nested">
              <Field label="Project name">
                <input
                  value={newProjectName}
                  onChange={(e) => {
                    setNewProjectName(e.target.value);
                    if (!projectDomainTouched.current) {
                      const slug = slugLabel(e.target.value);
                      setNewProjectDomain(slug ? `${slug}.test` : "");
                    }
                  }}
                  placeholder="acme"
                  required
                />
              </Field>
              <Field label="Project domain">
                <input
                  value={newProjectDomain}
                  onChange={(e) => {
                    projectDomainTouched.current = true;
                    setNewProjectDomain(e.target.value);
                  }}
                  placeholder="acme.test"
                  spellCheck={false}
                  required
                />
              </Field>
            </div>
          )}

          {isNew && servers && servers.length > 0 && (
            <div className="field">
              <span className="field-label">Running on this machine</span>
              <div className="server-list" role="listbox" aria-label="Running servers">
                {servers.map((server) => (
                  <button
                    key={server.port}
                    type="button"
                    role="option"
                    aria-selected={picked === server.port}
                    className={cx("server-option", picked === server.port && "selected")}
                    onClick={() => void pickServer(server)}
                  >
                    <span className="server-port">:{server.port}</span>
                    <span className="server-name">
                      {(server.cwd && folderName(server.cwd)) || server.command || "unknown"}
                    </span>
                    <span className="server-meta">
                      {server.command}
                      {server.pid ? ` · ${server.pid}` : ""}
                    </span>
                    {picked === server.port && <Icon name="check" size={14} />}
                  </button>
                ))}
              </div>
              <span className="hint">Pick one to forward its port, or fill in the form to start a new one.</span>
            </div>
          )}

          <Field label="Folder" hint={framework ? `Detected ${framework}` : "Optional for forward-only apps"}>
            <div className="input-group">
              <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="/path/to/app" spellCheck={false} />
              <Button type="button" icon="folder" onClick={() => void pickFolder()}>
                Choose…
              </Button>
            </div>
          </Field>

          <div className="row">
            <Field label="Name">
              <input value={name} onChange={(e) => setNameAndSubdomain(e.target.value)} placeholder="web" autoFocus required />
            </Field>
            <Field label="Port" hint="Empty picks a free one">
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => {
                  setPort(e.target.value);
                  setPicked(null);
                }}
                placeholder={autoHint}
              />
            </Field>
          </div>

          <Field
            label="Domain"
            error={domainError && primary ? domainError : null}
            hint={baseDomain ? <>Leave empty to use <code>{baseDomain}</code> itself.</> : "Choose a project first."}
          >
            <div className="domain-input">
              <input
                value={subdomain}
                onChange={(e) => {
                  subdomainTouched.current = true;
                  setSubdomain(e.target.value.toLowerCase());
                }}
                placeholder="(root)"
                spellCheck={false}
                style={{ width: `calc(${Math.max(subdomain.length, 6)}ch + 12px)` }}
              />
              <span className="domain-suffix">{subdomain.trim() ? "." : ""}{baseDomain || "project domain"}</span>
            </div>
          </Field>
          {primary && !domainError && (
            <p className="url-preview">
              <Icon name="arrow" size={12} /> {scheme}://{primary}
            </p>
          )}
          {warnings.length > 0 && (
            <div className="inline-warning">
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          )}

          <Field
            label="Start command"
            hint={
              <>
                Leave empty to only forward the domain. Lokal sets <code>PORT</code>; use <code>{"{port}"}</code> for
                tools that need a flag.
              </>
            }
          >
            <input
              className="mono"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="npm run dev"
              spellCheck={false}
            />
          </Field>

          <Toggle
            label="Start when Lokal opens"
            checked={autoStart && Boolean(command.trim())}
            disabled={!command.trim()}
            onChange={setAutoStart}
          />

          <button type="button" className="disclosure" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced}>
            <Icon name="arrow" size={12} /> Advanced
          </button>
          {showAdvanced && (
            <div className="advanced">
              <Field label="Extra domains" hint="Comma separated full hostnames, e.g. www.acme.test">
                <input
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="www.acme.test"
                  spellCheck={false}
                />
              </Field>
              <Toggle
                label="Rewrite Host header"
                hint={<>Send <code>Host: localhost:{port || "port"}</code> upstream, for servers that reject unknown hosts.</>}
                checked={rewriteHost}
                onChange={setRewriteHost}
              />
              <Field label="Environment variables" hint="One KEY=value per line">
                <textarea
                  className="mono"
                  rows={4}
                  value={envText}
                  onChange={(e) => setEnvText(e.target.value)}
                  placeholder={"NODE_ENV=development\nAPI_URL=https://api.acme.test"}
                  spellCheck={false}
                />
              </Field>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          <span className="hint">
            {state.settings.autoSyncHosts && isNew ? "Saving updates your hosts file; your OS may ask for your password." : ""}
          </span>
          <div className="modal-foot-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={saving || !name.trim() || !baseDomain || Boolean(domainError)}
            >
              {saving ? "Saving…" : isNew ? "Create app" : "Save"}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
