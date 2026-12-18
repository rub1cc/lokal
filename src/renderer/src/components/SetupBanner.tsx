import { useState, type JSX } from "react";
import type { AppState } from "@shared/types";
import type { Notify } from "../App";
import { api } from "../lib";
import { Button, Icon } from "../ui";

/** The single most important setup step still missing, if any. */
export function SetupBanner({
  state,
  notify,
  onOpenSettings,
}: {
  state: AppState;
  notify: Notify;
  onOpenSettings: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(true);
    try {
      notify(await fn(), success);
    } finally {
      setBusy(false);
    }
  };

  const { proxy, system, settings } = state;

  if (!proxy.running) {
    return (
      <div className="banner banner-error">
        <Icon name="shield" />
        <div className="banner-text">
          <strong>The proxy is not running.</strong> {proxy.error}
        </div>
        <Button size="sm" onClick={() => void run(api.restartProxy, "Proxy started")} disabled={busy}>
          Retry
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpenSettings}>
          Settings
        </Button>
      </div>
    );
  }

  const banners: JSX.Element[] = [];

  // Port fallback first: it breaks the main promise (URLs without a port).
  if (proxy.error) {
    banners.push(
      <div key="ports" className="banner banner-warn">
        <Icon name="shield" />
        <div className="banner-text">{proxy.error}</div>
        <Button size="sm" onClick={() => void run(api.restartProxy, "Proxy is now on its preferred ports")} disabled={busy}>
          Retry
        </Button>
        {system.platform === "linux" && (
          <Button size="sm" onClick={() => void run(api.allowLowPorts, "Ports 80 and 443 enabled")} disabled={busy}>
            Allow ports 80/443
          </Button>
        )}
      </div>
    );
  }

  if (settings.tls && !system.caTrusted) {
    banners.push(
      <div key="trust" className="banner">
        <Icon name="shield" />
        <div className="banner-text">
          <strong>Trust the Lokal certificate</strong> so browsers accept HTTPS for your domains without warnings.
        </div>
        <Button size="sm" variant="primary" onClick={() => void run(api.trustCa, "Certificate trusted. Restart your browser if it still warns.")} disabled={busy}>
          {busy ? "Waiting…" : "Trust certificate"}
        </Button>
      </div>
    );
  }

  if (!system.hostsInSync && state.projects.length > 0) {
    banners.push(
      <div key="hosts" className="banner">
        <Icon name="shield" />
        <div className="banner-text">
          <strong>Hosts file out of date.</strong>{" "}
          {system.hostsMissing.length > 0
            ? `${system.hostsMissing.slice(0, 3).join(", ")}${system.hostsMissing.length > 3 ? "…" : ""} won't resolve yet.`
            : "It lists domains that no project uses."}
        </div>
        <Button size="sm" variant="primary" onClick={() => void run(api.syncHosts, "Hosts file updated")} disabled={busy}>
          {busy ? "Waiting…" : "Update hosts"}
        </Button>
      </div>
    );
  }

  return banners.length ? <div className="banners">{banners}</div> : null;
}
