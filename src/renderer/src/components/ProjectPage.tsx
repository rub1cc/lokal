import { useState } from "react";
import type { ActionResult, AppState, Project } from "@shared/types";
import type { Notify } from "../App";
import { api, appUrl } from "../lib";
import { Button, Icon, Menu, StatusDot, toneOf } from "../ui";

export function ProjectPage({
  state,
  project,
  notify,
  onEdit,
  onAddApp,
  onOpenApp,
  onEditApp,
}: {
  state: AppState;
  project: Project;
  notify: Notify;
  onEdit: () => void;
  onAddApp: () => void;
  onOpenApp: (id: string) => void;
  onEditApp: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmApp, setConfirmApp] = useState<string | null>(null);
  const apps = state.apps.filter((a) => a.projectId === project.id);
  const managed = apps.filter((a) => a.command);
  const running = managed.filter((a) => ["running", "starting"].includes(state.runtime[a.id]?.status));

  const act = async (fn: () => Promise<ActionResult>) => {
    setBusy(true);
    try {
      notify(await fn());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p className="lede mono">{project.domain}</p>
        </div>
        <div className="project-actions">
          {managed.length > 0 &&
            (running.length > 0 ? (
              <Button variant="danger" icon="stop" onClick={() => void act(() => api.stopProject(project.id))} disabled={busy}>
                Stop all
              </Button>
            ) : (
              <Button variant="primary" icon="play" onClick={() => void act(() => api.startProject(project.id))} disabled={busy}>
                Start all
              </Button>
            ))}
          <Button icon="plus" onClick={onAddApp}>
            Add app
          </Button>
          {confirmDelete ? (
            <span className="confirm">
              Delete {project.name}
              {apps.length ? ` and its ${apps.length} app${apps.length > 1 ? "s" : ""}` : ""}?
              <Button variant="danger" size="sm" onClick={() => void act(() => api.deleteProject(project.id))}>
                Delete
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Menu
              items={[
                { label: "Edit project", icon: "edit", onSelect: onEdit },
                "separator",
                { label: "Delete project…", icon: "trash", danger: true, onSelect: () => setConfirmDelete(true) },
              ]}
            />
          )}
        </div>
      </header>

      {apps.length === 0 ? (
        <div className="forward-note">
          <Icon name="plus" />
          <p>
            No apps yet. An app named <strong>web</strong> gets <code>web.{project.domain}</code>, or{" "}
            <code>{project.domain}</code> itself if you clear the subdomain.{" "}
            <button className="link" onClick={onAddApp}>
              Add an app
            </button>
          </p>
        </div>
      ) : (
        <table className="table app-table">
          <thead>
            <tr>
              <th>App</th>
              <th>Domain</th>
              <th>Port</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {apps.map((a) => {
              const rt = state.runtime[a.id];
              const active = rt.status === "running" || rt.status === "starting";
              return (
                <tr key={a.id} className="clickable" onClick={() => onOpenApp(a.id)}>
                  <td>
                    <span className="app-cell">
                      <StatusDot tone={toneOf(rt, Boolean(a.command))} />
                      <span className="strong">{a.name}</span>
                      {!a.command && <span className="tag">forward</span>}
                    </span>
                  </td>
                  <td>
                    <a
                      className="domain-link small"
                      href={appUrl(state, a)}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void api.openUrl(appUrl(state, a));
                      }}
                    >
                      {a.domains[0]}
                      <Icon name="external" size={11} />
                    </a>
                  </td>
                  <td className="mono muted">
                    {a.port}
                    {a.autoPort ? " · auto" : ""}
                  </td>
                  <td className="cell-actions" onClick={(e) => e.stopPropagation()}>
                    {confirmApp === a.id ? (
                      <span className="confirm">
                        Delete?
                        <Button variant="danger" size="sm" onClick={() => void act(() => api.deleteApp(a.id))}>
                          Delete
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmApp(null)}>
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <span className="row-actions">
                        {a.command &&
                          (active ? (
                            <Button size="sm" variant="ghost" icon="stop" title="Stop" onClick={() => void act(() => api.stopApp(a.id))} disabled={busy} />
                          ) : (
                            <Button size="sm" variant="ghost" icon="play" title="Start" onClick={() => void act(() => api.startApp(a.id))} disabled={busy} />
                          ))}
                        <Menu
                          size="sm"
                          items={[
                            { label: "Open in browser", icon: "external", onSelect: () => void api.openUrl(appUrl(state, a)) },
                            ...(a.command
                              ? [{ label: "Restart", icon: "restart", disabled: !active || busy, onSelect: () => void act(() => api.restartApp(a.id)) }]
                              : []),
                            { label: "Edit app", icon: "edit", onSelect: () => onEditApp(a.id) },
                            "separator",
                            { label: "Delete app…", icon: "trash", danger: true, onSelect: () => setConfirmApp(a.id) },
                          ]}
                        />
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
