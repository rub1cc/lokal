import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AppState, LogLine, Project } from "@shared/types";
import type { Notify } from "../App";
import { api, cx, formatUptime, projectUrl, stripAnsi } from "../lib";
import { Button, Icon, StatusBadge, toneOf } from "../ui";

const MAX_LINES = 3000;

export function ProjectView({
  state,
  project,
  notify,
  onEdit,
}: {
  state: AppState;
  project: Project;
  notify: Notify;
  onEdit: () => void;
}) {
  const rt = state.runtime[project.id];
  const managed = Boolean(project.command);
  const tone = toneOf(rt, managed);
  const active = rt.status === "running" || rt.status === "starting";
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const url = projectUrl(state, project);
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
      ? `Forwarding to :${project.port}`
      : !managed
        ? `Nothing on :${project.port}`
        : tone === "external"
          ? `Port ${project.port} in use outside Lokal`
          : undefined;

  return (
    <div className="project-view">
      <header className="project-header">
        <div className="project-title">
          <h1>{project.name}</h1>
          <StatusBadge tone={managed ? tone : rt.reachable ? "running" : "stopped"} label={badgeLabel} />
        </div>
        <div className="project-actions">
          <Button icon="external" onClick={() => void api.openUrl(url)} disabled={!state.proxy.running}>
            Open
          </Button>
          {managed &&
            (active ? (
              <>
                <Button icon="restart" onClick={() => void act(() => api.restartProject(project.id))} disabled={busy} title="Restart" />
                <Button variant="danger" icon="stop" onClick={() => void act(() => api.stopProject(project.id))} disabled={busy || rt.status === "stopping"}>
                  Stop
                </Button>
              </>
            ) : (
              <Button variant="primary" icon="play" onClick={() => void act(() => api.startProject(project.id))} disabled={busy || rt.status === "stopping"}>
                Start
              </Button>
            ))}
          <Button variant="ghost" icon="edit" onClick={onEdit} title="Edit project" />
          {confirmDelete ? (
            <span className="confirm">
              Delete?
              <Button variant="danger" size="sm" onClick={() => void act(() => api.deleteProject(project.id))}>
                Delete
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button variant="ghost" icon="trash" onClick={() => setConfirmDelete(true)} title="Delete project" />
          )}
        </div>
      </header>

      <section className="facts">
        <div className="fact fact-wide">
          <span className="fact-label">{project.domains.length > 1 ? "Domains" : "Domain"}</span>
          <span className="domain-list">
            {project.domains.map((d) => (
              <a
                key={d}
                className="domain-link"
                href={projectUrl(state, project, d)}
                onClick={(e) => {
                  e.preventDefault();
                  void api.openUrl(projectUrl(state, project, d));
                }}
              >
                {projectUrl(state, project, d).replace(/^https?:\/\//, "")}
                <Icon name="external" size={12} />
              </a>
            ))}
          </span>
        </div>
        <div className={cx("fact", !managed && "fact-wide")}>
          <span className="fact-label">Upstream</span>
          <span className="mono">localhost:{project.port}</span>
        </div>
        {managed && (
          <div className="fact">
            <span className="fact-label">Process</span>
            <span className="mono">
              {rt.pid ? `pid ${rt.pid} · up ${formatUptime(rt.startedAt)}` : rt.exitCode != null ? `exited ${rt.exitCode}` : "—"}
            </span>
          </div>
        )}
        {project.cwd && (
          <div className="fact fact-wide">
            <span className="fact-label">Folder</span>
            <button className="path-link mono" onClick={() => void api.openPath(project.cwd)} title="Open folder">
              <Icon name="folder" size={13} />
              {project.cwd}
            </button>
          </div>
        )}
        <div className="fact fact-wide">
          <span className="fact-label">Command</span>
          <span className="mono">{managed ? project.command.replaceAll("{port}", String(project.port)) : "Forward only — start the server yourself"}</span>
        </div>
      </section>

      {managed ? (
        <Logs projectId={project.id} />
      ) : (
        <div className="forward-note">
          <Icon name="arrow" />
          <p>
            Lokal routes <strong>{project.domains[0]}</strong> to port <strong>{project.port}</strong>. Run your server
            however you like; add a start command to manage it from here.
          </p>
        </div>
      )}
    </div>
  );
}

function Logs({ projectId }: { projectId: string }) {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void api.getLogs(projectId).then((l) => alive && setLines(l));
    const off = api.onLog((line) => {
      if (line.projectId !== projectId) return;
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
  }, [projectId]);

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
              void api.clearLogs(projectId);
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
