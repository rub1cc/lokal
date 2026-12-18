// Acme storefront: a tiny sample dev server for the Lokal demo. Serves one page on $PORT.
const http = require("http");
const port = Number(process.env.PORT || 3000);

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Acme</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 -apple-system, "Segoe UI", sans-serif; background: #0b0b0c; color: #ededed; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 22px 48px; border-bottom: 1px solid #1f1f1f; }
  .logo { font-weight: 700; letter-spacing: -0.03em; font-size: 20px; }
  nav { display: flex; gap: 28px; color: #a1a1a1; font-size: 14px; }
  .hero { padding: 72px 48px 40px; max-width: 760px; }
  h1 { font-size: 56px; line-height: 1.02; letter-spacing: -0.045em; margin: 0 0 18px; }
  .hero p { color: #a1a1a1; font-size: 19px; margin: 0 0 28px; }
  .btn { display: inline-block; background: #ededed; color: #0b0b0c; padding: 11px 20px; border-radius: 8px; font-weight: 600; font-size: 14px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; padding: 24px 48px 48px; }
  .card { border: 1px solid #1f1f1f; border-radius: 12px; overflow: hidden; background: #111; }
  .swatch { height: 150px; }
  .meta { padding: 14px 16px; display: flex; justify-content: space-between; font-size: 14px; }
  .meta span:last-child { color: #a1a1a1; }
  #status { position: fixed; right: 20px; bottom: 16px; font: 12px ui-monospace, monospace; color: #6b6b6b; }
</style></head>
<body>
  <header><div class="logo">acme.</div><nav><span>Shop</span><span>Collections</span><span>About</span><span>Cart (0)</span></nav></header>
  <section class="hero">
    <h1>Objects for slow mornings.</h1>
    <p>Ceramics, linen and lamps, made in small batches.</p>
    <span class="btn">Shop the collection</span>
  </section>
  <section class="grid">
    <div class="card"><div class="swatch" style="background:linear-gradient(135deg,#d6c3a5,#8a6f4e)"></div><div class="meta"><span>Stoneware mug</span><span>$28</span></div></div>
    <div class="card"><div class="swatch" style="background:linear-gradient(135deg,#9fb3a8,#3f5a50)"></div><div class="meta"><span>Linen throw</span><span>$96</span></div></div>
    <div class="card"><div class="swatch" style="background:linear-gradient(135deg,#e8e2d6,#a39a88)"></div><div class="meta"><span>Paper lamp</span><span>$140</span></div></div>
  </section>
  <div id="status">served by web · port ${port}</div>
</body></html>`;

http
  .createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(page);
  })
  .listen(port, () => console.log(`acme web ready on http://localhost:${port}`));
