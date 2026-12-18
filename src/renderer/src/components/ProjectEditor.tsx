import { useEffect, useMemo, useRef, useState } from "react";
import type { AppState, ProjectInput } from "@shared/types";
import { domainWarning, normalizeDomain, validateDomain } from "@shared/domains";
import type { Notify } from "../App";
import { api } from "../lib";
import { Button, Field, Icon, Toggle } from "../ui";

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

export function ProjectEditor({
  state,
  initial,
  onClose,
  onSaved,
  notify,
}: {
  state: AppState;
  initial: ProjectInput;
  onClose: () => void;
  onSaved: (id: string) => void;
  notify: Notify;
}) {
  const isNew = !initial.id;
  const [name, setName] = useState(initial.name);
  const [domainsText, setDomainsText] = useState(initial.domains.join(", "));
  const [port, setPort] = useState(String(initial.port));
  const [cwd, setCwd] = useState(initial.cwd);
  const [command, setCommand] = useState(initial.command);
  const [envText, setEnvText] = useState(envToText(initial.env));
  const [rewriteHost, setRewriteHost] = useState(initial.rewriteHost);
  const [autoStart, setAutoStart] = useState(initial.autoStart);
  const [framework, setFramework] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(Object.keys(initial.env).length > 0 || initial.rewriteHost);
  const nameRef = useRef<HTMLInputElement>(null);
  const domainTouched = useRef(initial.domains.length > 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const domains = useMemo(
    () => domainsText.split(/[\s,]+/).map(normalizeDomain).filter(Boolean),
    [domainsText]
  );
  const domainError = domains.map(validateDomain).find(Boolean) ?? null;
  // One warning per TLD is enough: project1.com and www.project1.com share the same advice.
  const warnings = [
    ...new Map(
      domains
        .map((d) => [d.slice(d.lastIndexOf(".")), domainWarning(d, state.settings.tls)] as const)
        .filter(([, w]) => w)
    ).values(),
  ].map((w) => w!.replace(/While Lokal routes \S+,/, "While Lokal routes these domains,"));

  const pickFolder = async () => {
    const dir = await api.pickFolder();
    if (!dir) return;
    setCwd(dir);
    const detected = await api.detectProject(dir);
    setFramework(detected.framework);
    if (!name.trim()) setName(detected.name);
    if (!domainTouched.current) setDomainsText(detected.domain);
    if (!command.trim()) setCommand(detected.command);
  };

  const onNameChange = (value: string) => {
    setName(value);
    if (!domainTouched.current) {
      const slug = value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
      setDomainsText(slug ? `${slug}.test` : "");
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const result = await api.saveProject({
        id: initial.id,
        name,
        domains,
        port: Number(port),
        cwd,
        command,
        env: textToEnv(envText),
        rewriteHost,
        autoStart,
      });
      if (notify(result) && result.project) onSaved(result.project.id);
    } finally {
      setSaving(false);
    }
  };

  const willSyncHosts = state.settings.autoSyncHosts && domains.join() !== initial.domains.join();

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save} aria-label={isNew ? "New project" : "Edit project"}>
        <header className="modal-head">
          <h2>{isNew ? "New project" : `Edit ${initial.name}`}</h2>
          <Button type="button" variant="ghost" icon="close" onClick={onClose} title="Close" />
        </header>

        <div className="modal-body">
          <Field label="Project folder" hint={framework ? `Detected ${framework}` : "Optional for forward-only projects"}>
            <div className="input-group">
              <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="/path/to/project" spellCheck={false} />
              <Button type="button" icon="folder" onClick={() => void pickFolder()}>
                Choose…
              </Button>
            </div>
          </Field>

          <div className="row">
            <Field label="Name">
              <input ref={nameRef} value={name} onChange={(e) => onNameChange(e.target.value)} placeholder="my-app" autoFocus required />
            </Field>
            <Field label="Port" hint="Where the dev server listens">
              <input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
              />
            </Field>
          </div>

          <Field
            label="Domains"
            error={domainError}
            hint="Comma separated. The first is the main URL, e.g. project1.test, api.project1.test"
          >
            <input
              value={domainsText}
              onChange={(e) => {
                domainTouched.current = true;
                setDomainsText(e.target.value);
              }}
              placeholder="project1.test"
              spellCheck={false}
              required
            />
          </Field>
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
                  placeholder={"NODE_ENV=development\nAPI_URL=https://api.project1.test"}
                  spellCheck={false}
                />
              </Field>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          <span className="hint">{willSyncHosts ? "Saving updates your hosts file; your OS may ask for your password." : ""}</span>
          <div className="modal-foot-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving || Boolean(domainError) || !name.trim()}>
              {saving ? "Saving…" : isNew ? "Create project" : "Save"}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
