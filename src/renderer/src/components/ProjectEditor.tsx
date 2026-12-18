import { useEffect, useRef, useState } from "react";
import type { AppState, ProjectInput } from "@shared/types";
import { domainWarning, normalizeDomain, validateDomain } from "@shared/domains";
import { slugLabel } from "@shared/model";
import type { Notify } from "../App";
import { api } from "../lib";
import { Button, Field } from "../ui";

export function ProjectEditor({
  state,
  initial,
  onClose,
  onSaved,
  notify,
}: {
  state: AppState;
  initial: ProjectInput;
  onClose: () => void;
  onSaved: (id: string) => void;
  notify: Notify;
}) {
  const isNew = !initial.id;
  const [name, setName] = useState(initial.name);
  const [domain, setDomain] = useState(initial.domain);
  const [saving, setSaving] = useState(false);
  const domainTouched = useRef(!isNew);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const normalized = normalizeDomain(domain);
  const error = normalized ? validateDomain(normalized) : null;
  const warning = normalized && !error ? domainWarning(normalized, state.settings.tls) : null;
  const appCount = initial.id ? state.apps.filter((a) => a.projectId === initial.id).length : 0;
  const moving = !isNew && normalized !== initial.domain && appCount > 0;

  const save = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setSaving(true);
    try {
      const result = await api.saveProject({ id: initial.id, name, domain: normalized });
      if (notify(result) && result.project) onSaved(result.project.id);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal modal-sm" onSubmit={save} aria-label={isNew ? "New project" : "Edit project"}>
        <header className="modal-head">
          <h2>{isNew ? "New project" : `Edit ${initial.name}`}</h2>
          <Button type="button" variant="ghost" icon="close" onClick={onClose} title="Close" />
        </header>
        <div className="modal-body">
          <Field label="Name">
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!domainTouched.current) {
                  const slug = slugLabel(e.target.value);
                  setDomain(slug ? `${slug}.test` : "");
                }
              }}
              placeholder="acme"
              autoFocus
              required
            />
          </Field>
          <Field
            label="Domain"
            error={error}
            hint={<>Apps get <code>{"{name}"}.{normalized || "acme.test"}</code> by default, or the domain itself.</>}
          >
            <input
              value={domain}
              onChange={(e) => {
                domainTouched.current = true;
                setDomain(e.target.value);
              }}
              placeholder="acme.test"
              spellCheck={false}
              required
            />
          </Field>
          {warning && <div className="inline-warning"><p>{warning}</p></div>}
          {moving && (
            <div className="inline-warning">
              <p>
                {appCount === 1 ? "Its app moves" : `All ${appCount} apps move`} to <code>{normalized}</code>.
              </p>
            </div>
          )}
        </div>
        <footer className="modal-foot">
          <span />
          <div className="modal-foot-actions">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving || !name.trim() || !normalized || Boolean(error)}>
              {saving ? "Saving…" : isNew ? "Create project" : "Save"}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
