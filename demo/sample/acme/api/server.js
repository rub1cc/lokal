// Acme API: a tiny sample JSON server for the Lokal demo. Lokal starts it with $PORT set.
const http = require("http");
const port = Number(process.env.PORT || 4000);

const products = [
  { id: 1, name: "Stoneware mug", price: 28 },
  { id: 2, name: "Linen throw", price: 96 },
  { id: 3, name: "Paper lamp", price: 140 },
];

console.log("compiling routes…");
http
  .createServer((req, res) => {
    const started = Date.now();
    res.setHeader("content-type", "application/json");
    res.setHeader("access-control-allow-origin", "*");
    const body = req.url.startsWith("/products") ? { products } : { name: "acme-api", status: "ok", host: req.headers.host };
    res.end(JSON.stringify(body, null, 2));
    console.log(`${req.method} ${req.url} 200 ${Date.now() - started}ms`);
  })
  .listen(port, () => console.log(`acme api listening on :${port}`));
