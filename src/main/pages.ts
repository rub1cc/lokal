interface PageOptions {
  title: string;
  /** Trusted HTML. Callers escape any user-controlled parts. */
  message: string;
  links?: { href: string; label: string; detail: string }[];
  autoReload?: boolean;
}

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function errorPage({ title, message, links = [], autoReload = false }: PageOptions): string {
  const list = links.length
    ? `<ul>${links
        .map(
          (l) =>
            `<li><a href="${escape(l.href)}">${escape(l.label)}</a><span>${escape(l.detail)}</span></li>`
        )
        .join("")}</ul>`
    : "";
  const reload = autoReload
    ? `<script>setTimeout(function(){location.reload()},2000)</script>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} · Lokal</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--muted:#78716c;--line:#e7e5e4;--accent:#0d9488}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#f5f5f4;--muted:#a8a29e;--line:#292524;--accent:#2dd4bf}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:560px;padding:40px 24px}
.brand{font-weight:600;letter-spacing:.02em;color:var(--accent);font-size:13px;text-transform:uppercase}
h1{font-size:24px;margin:8px 0 12px;line-height:1.25}
p{color:var(--muted);margin:0 0 24px}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--line);padding:2px 6px;border-radius:4px;color:var(--fg)}
ul{list-style:none;padding:0;margin:0;border-top:1px solid var(--line)}
li{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:1px solid var(--line)}
a{color:var(--accent);text-decoration:none;font-weight:500}a:hover{text-decoration:underline}
li span{color:var(--muted);font:13px ui-monospace,SFMono-Regular,Menlo,monospace}
</style></head>
<body><main><div class="brand">Lokal</div><h1>${escape(title)}</h1><p>${message}</p>${list}</main>${reload}</body></html>`;
}
