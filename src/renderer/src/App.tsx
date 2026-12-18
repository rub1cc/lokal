import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult, AppState, AppView, ProjectInput } from "@shared/types";
import { api, cx } from "./lib";
import { Button, Icon, StatusDot, toneOf } from "./ui";
import { AppDetail } from "./components/AppDetail";
import { AppEditor, type AppEditorInitial } from "./components/AppEditor";
import { ProjectEditor } from "./components/ProjectEditor";
import { ProjectPage } from "./components/ProjectPage";
import { DiscoverView } from "./components/DiscoverView";
import { SettingsView } from "./components/SettingsView";
import { SetupBanner } from "./components/SetupBanner";
import { Welcome } from "./components/Welcome";

type View =
  | { kind: "project"; id: string }
  | { kind: "app"; id: string }
  | { kind: "discover" }
  | { kind: "settings" }
  | { kind: "welcome" };

type Editing = { kind: "project"; initial: ProjectInput } | { kind: "app"; initial: AppEditorInitial };

function editInitial(a: AppView): AppEditorInitial {
  return {
    id: a.id,
    projectId: a.projectId,
    name: a.name,
    subdomain: a.subdomain,
    aliases: a.aliases,
    port: a.autoPort ? null : a.port,
    currentAutoPort: a.autoPort ? a.port : undefined,
    cwd: a.cwd,
    command: a.command,
    env: a.env,
    rewriteHost: a.rewriteHost,
    autoStart: a.autoStart,
  };
}

interface Toast {
  id: number;
  kind: "error" | "warning" | "info";
  text: string;
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = next.current++;
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 8000 : 5000);
  }, []);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  return { toasts, push, dismiss };
}

export type Notify = (result: ActionResult, success?: string) => boolean;

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [view, setView] = useState<View>({ kind: "welcome" });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const { toasts, push, dismiss } = useToasts();

  useEffect(() => {
    void api.getState().then((s) => {
      setState(s);
      if (s.projects.length) setView({ kind: "project", id: s.projects[0].id });
    });
    return api.onState(setState);
  }, []);

  useEffect(() => {
    if (state) document.documentElement.dataset.platform = state.system.platform;
  }, [state?.system.platform]);

  // Remember the project of the app on screen, to fall back to it if the app is deleted.
  const lastProject = useRef<string | undefined>(undefined);
  // Everything the UI has seen. A selection is only "gone" once it was seen and then removed:
  // right after saving, the new item is selected before the state that contains it arrives.
  const seen = useRef(new Set<string>());

  // Keep the selection valid when projects or apps are removed.
  useEffect(() => {
    if (!state) return;
    const present = new Set([...state.projects.map((p) => p.id), ...state.apps.map((a) => a.id)]);
    const selected = view.kind === "project" || view.kind === "app" ? view.id : undefined;
    const gone = selected !== undefined && !present.has(selected) && seen.current.has(selected);
    for (const id of present) seen.current.add(id);
    if (!gone) return;
    const parent = view.kind === "app" ? lastProject.current : undefined;
    if (parent && present.has(parent)) setView({ kind: "project", id: parent });
    else setView(state.projects.length ? { kind: "project", id: state.projects[0].id } : { kind: "welcome" });
  }, [state, view]);

  const notify: Notify = useCallback(
    (result, success) => {
      if (!result.ok) push("error", result.error ?? "Something went wrong");
      else if (result.warning) push("warning", result.warning);
      else if (success) push("info", success);
      return result.ok;
    },
    [push]
  );

  if (!state) return <div className="loading">Starting Lokal…</div>;

  const newProject = () => setEditing({ kind: "project", initial: { name: "", domain: "" } });

  const currentProjectId =
    view.kind === "project" ? view.id : view.kind === "app" ? state.apps.find((a) => a.id === view.id)?.projectId : undefined;

  const newApp = (preset: Partial<AppEditorInitial> = {}) =>
    setEditing({
      kind: "app",
      initial: {
        projectId: currentProjectId ?? state.projects[0]?.id ?? "",
        name: "",
        subdomain: "",
        aliases: [],
        port: null,
        cwd: "",
        command: "",
        env: {},
        rewriteHost: false,
        autoStart: false,
        ...preset,
      },
    });

  const selectedProject = view.kind === "project" ? state.projects.find((p) => p.id === view.id) : undefined;
  const selectedApp = view.kind === "app" ? state.apps.find((a) => a.id === view.id) : undefined;
  if (selectedApp) lastProject.current = selectedApp.projectId;
  const proxyPorts = [state.proxy.httpsPort, state.proxy.httpPort].filter(Boolean).join(" · ");

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-head drag">
          <div className="brand">
            <svg className="brand-mark" viewBox="0 0 237 326" aria-hidden="true">
              {/* "l." — same proportions as the app icon (scripts/make-icons.mjs). */}
              <rect x="0" y="0" width="100" height="326" rx="50" fill="currentColor" />
              <circle cx="177.5" cy="267" r="59" fill="currentColor" />
            </svg>
            Lokal
          </div>
          <span
            className={cx("proxy-pill", state.proxy.running ? "on" : "off")}
            title={state.proxy.error ?? (state.proxy.running ? `Proxy listening on ${proxyPorts}` : "Proxy stopped")}
          >
            <span className="pill-dot" />
            {state.proxy.running ? `:${proxyPorts}` : "proxy off"}
          </span>
        </div>

        <div className="sidebar-section-label">
          Projects
          <Button variant="ghost" size="sm" icon="plus" title="New project" onClick={newProject} />
        </div>
        <nav className="project-list">
          {state.projects.map((p) => {
            const apps = state.apps.filter((a) => a.projectId === p.id);
            const open = !collapsed[p.id];
            return (
              <div key={p.id} className="project-group">
                <div className={cx("group-head", view.kind === "project" && view.id === p.id && "active")}>
                  <button
                    className="group-toggle"
                    aria-label={open ? "Collapse" : "Expand"}
                    aria-expanded={open}
                    onClick={() => setCollapsed((c) => ({ ...c, [p.id]: open }))}
                  >
                    <Icon name="chevron" size={12} className={cx("chevron", open && "open")} />
                  </button>
                  <button className="group-name" onClick={() => setView({ kind: "project", id: p.id })}>
                    <span className="project-item-name">{p.name}</span>
                    <span className="project-item-domain">{p.domain}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="plus"
                    className="group-add"
                    title={`Add app to ${p.name}`}
                    onClick={() => newApp({ projectId: p.id })}
                  />
                </div>
                {open &&
                  apps.map((a) => (
                    <button
                      key={a.id}
                      className={cx("project-item app-item", view.kind === "app" && view.id === a.id && "active")}
                      onClick={() => setView({ kind: "app", id: a.id })}
                    >
                      <StatusDot tone={toneOf(state.runtime[a.id], Boolean(a.command))} />
                      <span className="project-item-text">
                        <span className="project-item-name">{a.name}</span>
                      </span>
                      <span className="project-item-port">{a.port}</span>
                    </button>
                  ))}
                {open && apps.length === 0 && (
                  <button className="app-item-empty" onClick={() => newApp({ projectId: p.id })}>
                    + Add app
                  </button>
                )}
              </div>
            );
          })}
          {state.projects.length === 0 && <p className="sidebar-empty">No projects yet.</p>}
        </nav>

        <div className="sidebar-foot">
          <button className={cx("nav-item", view.kind === "discover" && "active")} onClick={() => setView({ kind: "discover" })}>
            <Icon name="radar" /> Running servers
          </button>
          <button className={cx("nav-item", view.kind === "settings" && "active")} onClick={() => setView({ kind: "settings" })}>
            <Icon name="gear" /> Settings
          </button>
        </div>
      </aside>

      <main className="main">
        <div className="main-drag drag" />
        <SetupBanner state={state} notify={notify} onOpenSettings={() => setView({ kind: "settings" })} />
        {view.kind === "project" && selectedProject && (
          <ProjectPage
            key={selectedProject.id}
            state={state}
            project={selectedProject}
            notify={notify}
            onEdit={() => setEditing({ kind: "project", initial: { ...selectedProject } })}
            onAddApp={() => newApp({ projectId: selectedProject.id })}
            onOpenApp={(id) => setView({ kind: "app", id })}
            onEditApp={(id) => {
              const a = state.apps.find((x) => x.id === id);
              if (a) setEditing({ kind: "app", initial: editInitial(a) });
            }}
          />
        )}
        {view.kind === "app" && selectedApp && (
          <AppDetail
            key={selectedApp.id}
            state={state}
            app={selectedApp}
            project={state.projects.find((p) => p.id === selectedApp.projectId)}
            notify={notify}
            onEdit={() => setEditing({ kind: "app", initial: editInitial(selectedApp) })}
            onOpenProject={() => setView({ kind: "project", id: selectedApp.projectId })}
          />
        )}
        {view.kind === "discover" && (
          <DiscoverView
            state={state}
            onForward={(port, command) => newApp({ port, name: command ? command.toLowerCase() : "" })}
            onOpenApp={(id) => setView({ kind: "app", id })}
          />
        )}
        {view.kind === "settings" && <SettingsView state={state} notify={notify} />}
        {view.kind === "welcome" && <Welcome state={state} onCreate={newProject} onDiscover={() => setView({ kind: "discover" })} />}
      </main>

      {editing?.kind === "project" && (
        <ProjectEditor
          state={state}
          initial={editing.initial}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            const isNew = !editing.initial.id;
            setEditing(null);
            setView({ kind: "project", id });
            // A new project is empty: go straight on to its first app.
            if (isNew) newApp({ projectId: id });
          }}
          notify={notify}
        />
      )}
      {editing?.kind === "app" && (
        <AppEditor
          state={state}
          initial={editing.initial}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            setView({ kind: "app", id });
          }}
          notify={notify}
        />
      )}

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx("toast", `toast-${t.kind}`)}>
            <span>{t.text}</span>
            <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
