import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AppState, AppView, LogLine, Project } from "@shared/types";
import type { Notify } from "../App";
import { api, appUrl, cx, formatUptime, stripAnsi } from "../lib";
import { Button, Menu, Icon, StatusBadge, toneOf } from "../ui";
import { findMatches, splitLine } from "../logSearch";
import { detectLevel } from "../logLevel";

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

  // Search
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [onlyMatches, setOnlyMatches] = useState(false);
  const [current, setCurrent] = useState(0);
  // Bumped whenever the current match should be scrolled into view; new log lines alone don't.
  const [jump, setJump] = useState(0);
  const input = useRef<HTMLInputElement>(null);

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

  const texts = useMemo(() => lines.map((l) => stripAnsi(l.text)), [lines]);
  const levels = useMemo(() => texts.map(detectLevel), [texts]);
  const active = searching && query !== "";
  const matches = useMemo(() => (active ? findMatches(texts, query, caseSensitive) : []), [active, texts, query, caseSensitive]);
  // Index of the first match on each line that has one.
  const firstMatch = useMemo(() => {
    const map = new Map<number, number>();
    matches.forEach((m, i) => {
      if (!map.has(m.line)) map.set(m.line, i);
    });
    return map;
  }, [matches]);
  const shown = Math.min(current, Math.max(matches.length - 1, 0));

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  useLayoutEffect(() => {
    if (!jump) return;
    const el = box.current?.querySelector(".log-match.current");
    if (el) {
      setFollow(false);
      el.scrollIntoView({ block: "center" });
    }
  }, [jump]);

  // ⌘F / Ctrl+F opens the search, or selects its text if it is already open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearching(true);
        requestAnimationFrame(() => input.current?.select());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const search = (next: { query?: string; caseSensitive?: boolean; onlyMatches?: boolean }) => {
    if (next.query !== undefined) setQuery(next.query);
    if (next.caseSensitive !== undefined) setCaseSensitive(next.caseSensitive);
    if (next.onlyMatches !== undefined) setOnlyMatches(next.onlyMatches);
    setCurrent(0);
    setJump((n) => n + 1);
  };

  const step = (delta: number) => {
    if (!matches.length) return;
    setCurrent((shown + delta + matches.length) % matches.length);
    setJump((n) => n + 1);
  };

  const close = () => {
    setSearching(false);
    setOnlyMatches(false);
  };

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };

  const filtering = active && onlyMatches;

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
            icon="search"
            title="Search output (⌘F)"
            className={cx(searching && "is-on")}
            onClick={() => {
              if (searching) close();
              else {
                setSearching(true);
                requestAnimationFrame(() => input.current?.focus());
              }
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="copy"
            title="Copy output"
            onClick={() => void navigator.clipboard.writeText(texts.join("\n"))}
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
      {searching && (
        <div className="logs-search">
          <Icon name="search" size={14} className="logs-search-icon" />
          <input
            ref={input}
            value={query}
            placeholder="Search output"
            spellCheck={false}
            aria-label="Search output"
            onChange={(e) => search({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          />
          <span className={cx("logs-search-count", active && !matches.length && "none")}>
            {active ? (matches.length ? `${shown + 1} of ${matches.length}` : "No results") : ""}
          </span>
          <button
            type="button"
            className={cx("logs-toggle", caseSensitive && "is-on")}
            aria-pressed={caseSensitive}
            title="Match case"
            onClick={() => search({ caseSensitive: !caseSensitive })}
          >
            Aa
          </button>
          <button
            type="button"
            className={cx("logs-toggle", onlyMatches && "is-on")}
            aria-pressed={onlyMatches}
            title="Show only matching lines"
            onClick={() => search({ onlyMatches: !onlyMatches })}
          >
            <Icon name="filter" size={14} />
          </button>
          <span className="logs-search-sep" />
          <Button variant="ghost" size="sm" icon="up" title="Previous match (⇧Enter)" disabled={!matches.length} onClick={() => step(-1)} />
          <Button variant="ghost" size="sm" icon="down" title="Next match (Enter)" disabled={!matches.length} onClick={() => step(1)} />
          <Button variant="ghost" size="sm" icon="close" title="Close search (Esc)" onClick={close} />
        </div>
      )}
      <div className="logs-body" ref={box} onScroll={onScroll}>
        {lines.length === 0 ? (
          <div className="logs-empty">No output yet. Start the dev server to see its logs here.</div>
        ) : filtering && !matches.length ? (
          <div className="logs-empty">No lines match “{query}”.</div>
        ) : (
          lines.map((l, i) => {
            const first = firstMatch.get(i);
            if (filtering && first === undefined) return null;
            const text = texts[i];
            // A level the line states beats the stream it came from: many tools log everything to stderr.
            const tag = l.stream === "system" ? undefined : levels[i];
            return (
              <div key={i} className={cx("log-line", tag ? `log-level-${tag.level}` : `log-${l.stream}`)}>
                {first === undefined
                  ? tag
                    ? [text.slice(0, tag.start), <span key="tag" className="log-tag">{text.slice(tag.start, tag.end)}</span>, text.slice(tag.end)]
                    : text || " "
                  : splitLine(text, matches, first).map((seg, k) =>
                      seg.match === undefined ? (
                        seg.text
                      ) : (
                        <mark key={k} className={cx("log-match", seg.match === shown && "current")}>
                          {seg.text}
                        </mark>
                      )
                    )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
