import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { AppRuntime } from "@shared/types";
import { cx } from "./lib";

const paths: Record<string, ReactNode> = {
  play: <path d="M6 4.5v11l9-5.5-9-5.5Z" fill="currentColor" stroke="none" />,
  stop: <rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />,
  restart: <path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9M15.5 3.5v3h-3" />,
  external: <path d="M11 4h5v5M16 4l-7 7M14 11.5V15a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3.5" />,
  plus: <path d="M10 4v12M4 10h12" />,
  edit: <path d="M12.5 4.5l3 3L8 15H5v-3l7.5-7.5Z" />,
  trash: <path d="M4.5 6h11M8 6V4.5h4V6M6 6l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L14 6" />,
  radar: <path d="M10 10l5-5M16.5 10A6.5 6.5 0 1 1 10 3.5M13 10a3 3 0 1 1-3-3" />,
  gear: (
    <>
      <circle cx="10" cy="10" r="2.5" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
    </>
  ),
  folder: <path d="M3 6a1 1 0 0 1 1-1h3.5l1.5 1.5h7a1 1 0 0 1 1 1V14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6Z" />,
  shield: <path d="M10 3l6 2.5v4c0 3.5-2.6 6.2-6 7.5-3.4-1.3-6-4-6-7.5v-4L10 3Z" />,
  arrow: <path d="M4 10h12M12 6l4 4-4 4" />,
  chevron: <path d="M8 5l5 5-5 5" />,
  check: <path d="M4.5 10.5l3.5 3.5 7.5-8" />,
  more: (
    <>
      <circle cx="4.5" cy="10" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="10" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  close: <path d="M5 5l10 10M15 5L5 15" />,
  search: <path d="M8.75 14.5a5.75 5.75 0 1 0 0-11.5 5.75 5.75 0 0 0 0 11.5ZM13 13l3.5 3.5" />,
  filter: <path d="M3.5 5h13M6 10h8M8.5 15h3" />,
  up: <path d="M5 12.5l5-5 5 5" />,
  down: <path d="M5 7.5l5 5 5-5" />,
  copy: (
    <>
      <rect x="7" y="7" width="9" height="9" rx="1.5" />
      <path d="M13 7V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" />
    </>
  ),
  refresh: <path d="M4 10a6 6 0 0 1 10.3-4.2L16 7.5M16 4v3.5h-3.5M16 10a6 6 0 0 1-10.3 4.2L4 12.5M4 16v-3.5h3.5" />,
};

export function Icon({ name, size = 16, className }: { name: keyof typeof paths | string; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  icon?: string;
  size?: "sm" | "md";
};

export function Button({ variant = "secondary", icon, size = "md", className, children, ...rest }: ButtonProps) {
  return (
    <button className={cx("btn", `btn-${variant}`, size === "sm" && "btn-sm", !children && "btn-icon", className)} {...rest}>
      {icon && <Icon name={icon} size={size === "sm" ? 14 : 16} />}
      {children}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={cx("toggle-row", disabled && "disabled")}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {hint && <span className="hint">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

export type Tone = "running" | "starting" | "crashed" | "stopped" | "external";

export function toneOf(rt: AppRuntime | undefined, managed: boolean): Tone {
  if (!rt) return "stopped";
  if (rt.status === "running") return "running";
  if (rt.status === "starting" || rt.status === "stopping") return "starting";
  if (rt.status === "crashed") return "crashed";
  if (rt.reachable) return managed ? "external" : "running";
  return "stopped";
}

const TONE_LABEL: Record<Tone, string> = {
  running: "Running",
  starting: "Starting",
  crashed: "Crashed",
  stopped: "Stopped",
  external: "Port in use",
};

export function StatusDot({ tone }: { tone: Tone }) {
  return <span className={cx("dot", `dot-${tone}`)} aria-label={TONE_LABEL[tone]} />;
}

export function StatusBadge({ tone, label }: { tone: Tone; label?: string }) {
  return (
    <span className={cx("badge", `badge-${tone}`)}>
      <StatusDot tone={tone} />
      {label ?? TONE_LABEL[tone]}
    </span>
  );
}

export type MenuItem =
  | { label: string; icon?: string; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | "separator";

/** A "⋯" button that opens a list of secondary actions. */
export function Menu({ items, title = "More actions", size = "md" }: { items: MenuItem[]; title?: string; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>(".menu-item:not(:disabled)") ?? [])];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === "ArrowDown" ? index + 1 : index - 1;
      buttons[(next + buttons.length) % buttons.length]?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    root.current?.querySelector<HTMLButtonElement>(".menu-item:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="menu" ref={root} onClick={(e) => e.stopPropagation()}>
      <Button
        variant="ghost"
        size={size}
        icon="more"
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx(open && "is-open")}
        onClick={() => {
          // Open upwards near the bottom of the window so the list stays visible.
          const rect = root.current?.getBoundingClientRect();
          setUp(Boolean(rect && window.innerHeight - rect.bottom < 40 + items.length * 32));
          setOpen((v) => !v);
        }}
      />
      {open && (
        <div className={cx("menu-list", up && "up")} role="menu">
          {items.map((item, i) =>
            item === "separator" ? (
              <div key={`sep-${i}`} className="menu-sep" role="separator" />
            ) : (
              <button
                key={item.label}
                role="menuitem"
                className={cx("menu-item", item.danger && "danger")}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
              >
                {item.icon ? <Icon name={item.icon} size={14} /> : <span className="menu-icon-gap" />}
                {item.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
