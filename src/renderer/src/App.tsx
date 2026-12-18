import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResult, AppState, ProjectInput } from "@shared/types";
import { api, cx } from "./lib";
import iconUrl from "../../../resources/icon.png";
import { Button, Icon, StatusDot, toneOf } from "./ui";
import { ProjectView } from "./components/ProjectView";
import { ProjectEditor } from "./components/ProjectEditor";
import { DiscoverView } from "./components/DiscoverView";
import { SettingsView } from "./components/SettingsView";
import { SetupBanner } from "./components/SetupBanner";
import { Welcome } from "./components/Welcome";

type View = { kind: "project"; id: string } | { kind: "discover" } | { kind: "settings" } | { kind: "welcome" };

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
  const [editing, setEditing] = useState<ProjectInput | null>(null);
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

  // Keep the selection valid when projects are removed.
  useEffect(() => {
    if (!state) return;
    if (view.kind === "project" && !state.projects.some((p) => p.id === view.id)) {
      setView(state.projects.length ? { kind: "project", id: state.projects[0].id } : { kind: "welcome" });
    }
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

  const newProject = async (preset: Partial<ProjectInput> = {}) => {
    const port = preset.port ?? (await api.suggestPort());
    setEditing({
      name: "",
      domains: [],
      port,
      cwd: "",
      command: "",
      env: {},
      rewriteHost: false,
      autoStart: false,
      ...preset,
    });
  };

  const selected = view.kind === "project" ? state.projects.find((p) => p.id === view.id) : undefined;
  const proxyPorts = [state.proxy.httpsPort, state.proxy.httpPort].filter(Boolean).join(" · ");

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-head drag">
          <div className="brand">
            <img className="brand-mark" src={iconUrl} alt="" />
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
          <Button variant="ghost" size="sm" icon="plus" title="New project" onClick={() => void newProject()} />
        </div>
        <nav className="project-list">
          {state.projects.map((p) => {
            const rt = state.runtime[p.id];
            return (
              <button
                key={p.id}
                className={cx("project-item", view.kind === "project" && view.id === p.id && "active")}
                onClick={() => setView({ kind: "project", id: p.id })}
              >
                <StatusDot tone={toneOf(rt, Boolean(p.command))} />
                <span className="project-item-text">
                  <span className="project-item-name">{p.name}</span>
                  <span className="project-item-domain">{p.domains[0]}</span>
                </span>
                <span className="project-item-port">{p.port}</span>
              </button>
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
        {view.kind === "project" && selected && (
          <ProjectView
            key={selected.id}
            state={state}
            project={selected}
            notify={notify}
            onEdit={() => setEditing({ ...selected })}
          />
        )}
        {view.kind === "discover" && (
          <DiscoverView
            state={state}
            onForward={(port, command) =>
              void newProject({ port, name: command ? command.toLowerCase() : "", command: "" })
            }
            onOpenProject={(id) => setView({ kind: "project", id })}
          />
        )}
        {view.kind === "settings" && <SettingsView state={state} notify={notify} />}
        {view.kind === "welcome" && <Welcome state={state} onCreate={() => void newProject()} onDiscover={() => setView({ kind: "discover" })} />}
      </main>

      {editing && (
        <ProjectEditor
          state={state}
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            setView({ kind: "project", id });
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
