import { useCallback, useEffect, useState } from "react";
import type { AppState, ListeningPort } from "@shared/types";
import { api } from "../lib";
import { Button } from "../ui";

export function DiscoverView({
  state,
  onForward,
  onOpenProject,
}: {
  state: AppState;
  onForward: (port: number, command?: string) => void;
  onOpenProject: (id: string) => void;
}) {
  const [ports, setPorts] = useState<ListeningPort[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const scan = useCallback(async () => {
    setLoading(true);
    try {
      setPorts(await api.scanPorts());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void scan();
    const t = setInterval(() => void scan(), 5000);
    return () => clearInterval(t);
  }, [scan]);

  const visible = ports?.filter((p) => showAll || p.dev || p.projectId) ?? null;
  const hidden = (ports?.length ?? 0) - (visible?.length ?? 0);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Running servers</h1>
          <p className="lede">Local ports with something listening. Give any of them a domain in one click.</p>
        </div>
        <div className="page-head-actions">
          <label className="check">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show all processes
          </label>
          <Button icon="refresh" onClick={() => void scan()} disabled={loading}>
            {loading ? "Scanning…" : "Rescan"}
          </Button>
        </div>
      </header>

      {visible === null ? (
        <p className="muted">Scanning…</p>
      ) : visible.length === 0 ? (
        <p className="muted">No dev servers found{hidden ? ` (${hidden} other processes hidden)` : ""}.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Port</th>
              <th>Process</th>
              <th>PID</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => {
              const project = state.projects.find((x) => x.id === p.projectId);
              return (
                <tr key={p.port}>
                  <td className="mono strong">{p.port}</td>
                  <td>{p.command ?? "—"}</td>
                  <td className="mono muted">{p.pid ?? "—"}</td>
                  <td className="cell-actions">
                    {project ? (
                      <button className="link" onClick={() => onOpenProject(project.id)}>
                        {project.domains[0]} →
                      </button>
                    ) : (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => void api.openUrl(`http://localhost:${p.port}`)}>
                          Preview
                        </Button>
                        <Button size="sm" icon="plus" onClick={() => onForward(p.port, p.command)}>
                          Add domain
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {visible && visible.length > 0 && hidden > 0 && (
        <p className="hint">{hidden} other processes hidden (system apps and services).</p>
      )}
    </div>
  );
}
