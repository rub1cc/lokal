import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AppState, AppView, LogLine, Project } from "@shared/types";
import type { Notify } from "../App";
import { api, appUrl, cx, formatUptime, stripAnsi } from "../lib";
import { Button, Menu, Icon, StatusBadge, toneOf } from "../ui";

const MAX_LINES = 3000;

export function AppDetail({
  state,
  app,
  project,
  notify,
  onEdit,
  onOpenProject,
}: {
  state: AppState;
  app: AppView;
  project: Project | undefined;
  notify: Notify;
  onEdit: () => void;
  onOpenProject: () => void;
}) {
  const rt = state.runtime[app.id];
  const managed = Boolean(app.command);
  const tone = toneOf(rt, managed);
  const active = rt.status === "running" || rt.status === "starting";
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const url = appUrl(state, app);
  const [, tick] = useState(0);

  useEffect(() => {
    if (rt.status !== "running") return;
    const t = setInterval(() => tick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, [rt.status]);

  const act = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    try {
      notify(await fn());
    } finally {
      setBusy(false);
    }
  };

  const badgeLabel =
    !managed && rt.reachable
      ? `Forwarding to :${app.port}`
      : !managed
        ? `Nothing on :${app.port}`
        : tone === "external"
          ? `Port ${app.port} in use outside Lokal`
          : undefined;

  return (
    <div className="project-view">
      <header className="project-header">
        <div className="project-title">
          {project && (
            <button className="crumb" onClick={onOpenProject}>
              {project.name} /
            </button>
          )}
          <h1>{app.name}</h1>
          <StatusBadge tone={managed ? tone : rt.reachable ? "running" : "stopped"} label={badgeLabel} />
        </div>
        <div className="project-actions">
          <Button icon="external" onClick={() => void api.openUrl(url)} disabled={!state.proxy.running}>
            Open
          </Button>
          {managed &&
            (active ? (
              <Button variant="danger" icon="stop" onClick={() => void act(() => api.stopApp(app.id))} disabled={busy || rt.status === "stopping"}>
                Stop
              </Button>
            ) : (
              <Button variant="primary" icon="play" onClick={() => void act(() => api.startApp(app.id))} disabled={busy || rt.status === "stopping"}>
                Start
              </Button>
            ))}
          {confirmDelete ? (
            <span className="confirm">
              Delete {app.name}?
              <Button variant="danger" size="sm" onClick={() => void act(() => api.deleteApp(app.id))}>
                Delete
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Menu
              items={[
                ...(managed
                  ? [{ label: "Restart", icon: "restart", disabled: !active || busy, onSelect: () => void act(() => api.restartApp(app.id)) }]
                  : []),
                { label: "Copy URL", icon: "copy", onSelect: () => void navigator.clipboard.writeText(url).then(() => notify({ ok: true }, "URL copied")) },
                ...(app.cwd ? [{ label: "Open folder", icon: "folder", onSelect: () => void api.openPath(app.cwd) }] : []),
                { label: "Edit app", icon: "edit", onSelect: onEdit },
                "separator",
                { label: "Delete app…", icon: "trash", danger: true, onSelect: () => setConfirmDelete(true) },
              ]}
            />
          )}
        </div>
      </header>

      <section className="facts">
        <div className="fact fact-wide">
          <span className="fact-label">{app.domains.length > 1 ? "Domains" : "Domain"}</span>
          <span className="domain-list">
            {app.domains.map((d) => (
              <a
                key={d}
                className="domain-link"
                href={appUrl(state, app, d)}
                onClick={(e) => {
                  e.preventDefault();
                  void api.openUrl(appUrl(state, app, d));
                }}
              >
                {appUrl(state, app, d).replace(/^https?:\/\//, "")}
                <Icon name="external" size={12} />
              </a>
            ))}
          </span>
        </div>
        <div className={cx("fact", !managed && "fact-wide")}>
          <span className="fact-label">Upstream</span>
          <span className="mono">
            localhost:{app.port}
            {app.autoPort && <span className="muted"> · auto</span>}
          </span>
        </div>
        {managed && (
          <div className="fact">
            <span className="fact-label">Process</span>
            <span className="mono">
              {rt.pid ? `pid ${rt.pid} · up ${formatUptime(rt.startedAt)}` : rt.exitCode != null ? `exited ${rt.exitCode}` : "—"}
            </span>
          </div>
        )}
        {app.cwd && (
          <div className="fact fact-wide">
            <span className="fact-label">Folder</span>
            <button className="path-link mono" onClick={() => void api.openPath(app.cwd)} title="Open folder">
              <Icon name="folder" size={13} />
              {app.cwd}
            </button>
          </div>
        )}
        <div className="fact fact-wide">
          <span className="fact-label">Command</span>
          <span className="mono">{managed ? app.command.replaceAll("{port}", String(app.port)) : "Forward only — start the server yourself"}</span>
        </div>
      </section>

      {managed ? (
        <Logs appId={app.id} />
      ) : (
        <div className="forward-note">
          <Icon name="arrow" />
          <p>
            Lokal routes <strong>{app.domains[0]}</strong> to port <strong>{app.port}</strong>. Run your server
            however you like; add a start command to manage it from here.
          </p>
        </div>
      )}
    </div>
  );
}

function Logs({ appId }: { appId: string }) {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void api.getLogs(appId).then((l) => alive && setLines(l));
    const off = api.onLog((line) => {
      if (line.appId !== appId) return;
      setLines((prev) => {
        const next = prev.length >= MAX_LINES ? prev.slice(prev.length - MAX_LINES + 1) : prev.slice();
        next.push(line);
        return next;
      });
    });
    return () => {
      alive = false;
      off();
    };
  }, [appId]);

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };

  return (
    <section className="logs">
      <div className="logs-head">
        <span>Output</span>
        <div className="logs-tools">
          {!follow && (
            <Button variant="ghost" size="sm" onClick={() => setFollow(true)}>
              Jump to latest
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            icon="copy"
            title="Copy output"
            onClick={() => void navigator.clipboard.writeText(lines.map((l) => stripAnsi(l.text)).join("\n"))}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            title="Clear output"
            onClick={() => {
              void api.clearLogs(appId);
              setLines([]);
            }}
          />
        </div>
      </div>
      <div className="logs-body" ref={box} onScroll={onScroll}>
        {lines.length === 0 ? (
          <div className="logs-empty">No output yet. Start the dev server to see its logs here.</div>
        ) : (
          lines.map((l, i) => (
            <div key={i} className={cx("log-line", `log-${l.stream}`)}>
              {stripAnsi(l.text) || " "}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
