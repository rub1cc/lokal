import type { AppState } from "@shared/types";
import { Button } from "../ui";

export function Welcome({ state, onCreate, onDiscover }: { state: AppState; onCreate: () => void; onDiscover: () => void }) {
  const scheme = state.proxy.tls ? "https" : "http";
  return (
    <div className="page welcome">
      <h1>Every project gets its own domain.</h1>
      <p className="lede">
        Lokal runs one local proxy and routes each domain to its dev server, so <code>{scheme}://acme.test</code>{" "}
        and <code>{scheme}://api.acme.test</code> work side by side without port numbers.
      </p>
      <ol className="steps">
        <li>
          <strong>Create a project</strong> with a domain, like <code>acme.test</code>, or a real-looking
          one such as <code>acme.com</code>.
        </li>
        <li>
          <strong>Add its apps.</strong> An app named <code>api</code> gets <code>api.acme.test</code>. Pick its
          folder and Lokal detects the start command; leave the port empty and Lokal picks a free one.
        </li>
        <li>
          <strong>Start it here</strong>, or run it yourself and let Lokal forward the domain.
        </li>
      </ol>
      <div className="welcome-actions">
        <Button variant="primary" icon="plus" onClick={onCreate}>
          Add your first project
        </Button>
        <Button icon="radar" onClick={onDiscover}>
          Find running servers
        </Button>
      </div>
    </div>
  );
}
