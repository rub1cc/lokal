import type { AppState } from "@shared/types";
import { Button } from "../ui";

export function Welcome({ state, onCreate, onDiscover }: { state: AppState; onCreate: () => void; onDiscover: () => void }) {
  const scheme = state.proxy.tls ? "https" : "http";
  return (
    <div className="page welcome">
      <h1>Every project gets its own domain.</h1>
      <p className="lede">
        Lokal runs one local proxy and routes each domain to its dev server, so <code>{scheme}://project1.test</code>{" "}
        and <code>{scheme}://project2.test</code> work side by side without port numbers.
      </p>
      <ol className="steps">
        <li>
          <strong>Add a project.</strong> Pick its folder; Lokal detects the framework and start command.
        </li>
        <li>
          <strong>Choose a domain and port.</strong> Any name works: <code>shop.test</code>, <code>api.shop.test</code>,
          even <code>myapp.com</code>.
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
