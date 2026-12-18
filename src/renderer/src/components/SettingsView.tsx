import { useState } from "react";
import type { AppState, Settings } from "@shared/types";
import type { Notify } from "../App";
import { api } from "../lib";
import { Button, Field, Toggle } from "../ui";

export function SettingsView({ state, notify }: { state: AppState; notify: Notify }) {
  const { settings, system, proxy } = state;
  const [httpPort, setHttpPort] = useState(String(settings.httpPort));
  const [httpsPort, setHttpsPort] = useState(String(settings.httpsPort));
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const update = async (patch: Partial<Settings>) => {
    setBusy("settings");
    try {
      notify(await api.updateSettings(patch));
    } finally {
      setBusy(null);
    }
  };

  const action = async (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(key);
    try {
      notify(await fn(), success);
    } finally {
      setBusy(null);
    }
  };

  const portsDirty = httpPort !== String(settings.httpPort) || httpsPort !== String(settings.httpsPort);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="lede">One proxy serves every project domain. These settings apply to all of them.</p>
        </div>
      </header>

      <section className="card">
        <h2>Proxy</h2>
        <div className="status-line">
          <span className={proxy.running ? "ok" : "bad"}>{proxy.running ? "Running" : "Stopped"}</span>
          {proxy.running && (
            <span className="muted mono">
              {proxy.httpsPort ? `HTTPS :${proxy.httpsPort}` : ""} {proxy.httpPort ? `HTTP :${proxy.httpPort}` : ""}
            </span>
          )}
          <Button size="sm" icon="restart" onClick={() => void action("proxy", api.restartProxy, "Proxy restarted")} disabled={busy !== null}>
            Restart proxy
          </Button>
        </div>
        {proxy.error && <p className="field-error">{proxy.error}</p>}
        <Toggle
          label="HTTPS"
          hint="Serve every domain over HTTPS with a locally trusted certificate (HTTP/2)."
          checked={settings.tls}
          onChange={(tls) => void update({ tls })}
          disabled={busy !== null}
        />
        <Toggle
          label="Redirect HTTP to HTTPS"
          checked={settings.redirectToHttps}
          onChange={(redirectToHttps) => void update({ redirectToHttps })}
          disabled={!settings.tls || busy !== null}
        />
        <div className="row row-even">
          <Field label="HTTP port">
            <input type="number" value={httpPort} onChange={(e) => setHttpPort(e.target.value)} />
          </Field>
          <Field label="HTTPS port">
            <input type="number" value={httpsPort} onChange={(e) => setHttpsPort(e.target.value)} />
          </Field>
        </div>
        <p className="hint">Use 80 and 443 for URLs without a port. Other ports work, but URLs then include them.</p>
        {portsDirty && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => void update({ httpPort: Number(httpPort), httpsPort: Number(httpsPort) })}
            disabled={busy !== null}
          >
            Apply ports
          </Button>
        )}
      </section>

      <section className="card">
        <h2>Certificate</h2>
        <div className="status-line">
          <span className={system.caTrusted ? "ok" : "bad"}>{system.caTrusted ? "Trusted" : "Not trusted"}</span>
          <Button
            size="sm"
            onClick={() => void action("trust", api.trustCa, "Certificate trusted")}
            disabled={busy !== null}
          >
            {system.caTrusted ? "Trust again" : "Trust certificate"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void api.openPath(system.caPath.replace(/[/\\][^/\\]+$/, ""))}>
            Show files
          </Button>
          {!confirmRemove && (
            <Button size="sm" variant="danger" icon="trash" onClick={() => setConfirmRemove(true)} disabled={busy !== null}>
              Remove certificate
            </Button>
          )}
        </div>
        {confirmRemove && (
          <div className="confirm-box">
            <p>
              <strong>Remove the Lokal certificate from this computer?</strong> Lokal takes it out of your system's
              trusted certificates and deletes its private key. HTTPS on your domains shows browser warnings until you
              trust a new one, or turn HTTPS off above.
            </p>
            <div className="confirm-actions">
              <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon="trash"
                disabled={busy !== null}
                onClick={() =>
                  void action("remove", api.removeCa, "Certificate removed and its key deleted").then(() =>
                    setConfirmRemove(false)
                  )
                }
              >
                {busy === "remove" ? "Removing…" : "Remove"}
              </Button>
            </div>
          </div>
        )}
        <p className="hint">
          Lokal creates its own certificate authority on this machine and issues a certificate per domain. Remove it
          before uninstalling Lokal. Firefox keeps its own store: import <code>{system.caPath}</code> there, or set{" "}
          <code>security.enterprise_roots.enabled</code>.
        </p>
      </section>

      <section className="card">
        <h2>Hosts file</h2>
        <div className="status-line">
          <span className={system.hostsInSync ? "ok" : "bad"}>{system.hostsInSync ? "Up to date" : "Out of date"}</span>
          <Button size="sm" onClick={() => void action("hosts", api.syncHosts, "Hosts file updated")} disabled={busy !== null}>
            Update now
          </Button>
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => void api.refreshSystem()} title="Recheck" />
        </div>
        <Toggle
          label="Update automatically"
          hint={<>Write app domains to <code>{system.hostsPath}</code> when they change. Needs your password each time.</>}
          checked={settings.autoSyncHosts}
          onChange={(autoSyncHosts) => void update({ autoSyncHosts })}
          disabled={busy !== null}
        />
      </section>

      <section className="card">
        <h2>App</h2>
        <Toggle
          label="Keep running in the tray"
          hint="Closing the window keeps the proxy and dev servers running."
          checked={settings.runInTray}
          onChange={(runInTray) => void update({ runInTray })}
        />
        {system.platform === "linux" && (
          <div className="status-line">
            <span className="muted">Linux blocks ports below 1024 for apps by default.</span>
            <Button size="sm" onClick={() => void action("ports", api.allowLowPorts, "Ports 80 and 443 enabled")} disabled={busy !== null}>
              Allow ports 80/443
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
