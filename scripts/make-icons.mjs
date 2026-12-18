// Renders Lokal's "l." app and tray icons as PNGs with signed distance fields. No dependencies.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";

const out = join(import.meta.dirname, "..", "resources");
mkdirSync(out, { recursive: true });

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const sdBox = (x, y, cx, cy, h, r) => {
  const qx = Math.abs(x - cx) - h + r, qy = Math.abs(y - cy) - h + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdSeg = (x, y, ax, ay, bx, by, w) => {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * t, py - dy * t) - w;
};
const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;

/**
 * The glyph: "l." — a rounded bar and a dot, the first letter of Lokal and the dot of a
 * domain. Proportions come from the logo artwork, measured in bar widths:
 * bar 1 × 3.26, gap 0.185, dot diameter 1.18, bottoms aligned.
 */
const MARK_HEIGHT = 0.46; // of the icon canvas
const U = MARK_HEIGHT / 3.26;
const DOT_R = 0.59 * U;
const MARK_WIDTH = U + 0.185 * U + 2 * DOT_R;
const X0 = 0.5 - MARK_WIDTH / 2;
const TOP = 0.5 - MARK_HEIGHT / 2;
const BOTTOM = 0.5 + MARK_HEIGHT / 2;

function glyph(x, y) {
  const barX = X0 + U / 2;
  return Math.min(
    sdSeg(x, y, barX, TOP + U / 2, barX, BOTTOM - U / 2, U / 2),
    sdCircle(x, y, X0 + U + 0.185 * U + DOT_R, BOTTOM - DOT_R, DOT_R)
  );
}
const cover = (d, size) => Math.max(0, Math.min(1, 0.5 - d * size));
const mix = (a, b, t) => a + (b - a) * t;

function render(size, { background, inset = 0.1, glyphColor = [255, 255, 255], glyphScale = 1 }) {
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size, y = (py + 0.5) / size;
      let r = 0, g = 0, b = 0, a = 0;
      if (background) {
        const h = 0.5 - inset;
        const d = sdBox(x, y, 0.5, 0.5, h, h * 0.45);
        // Near-black tile, a touch lighter at the top, with a faint edge so it reads on dark docks.
        const t = (y - inset) / (1 - 2 * inset);
        const base = mix(26, 10, Math.max(0, Math.min(1, t)));
        const edge = Math.max(0, Math.min(1, cover(d, size) - cover(d + 0.006, size))) * 0.12;
        r = g = b = base + (255 - base) * edge;
        a = cover(d, size);
      }
      const gx = 0.5 + (x - 0.5) / glyphScale, gy = 0.5 + (y - 0.5) / glyphScale;
      const ga = cover(glyph(gx, gy) * glyphScale, size);
      // Composite the glyph over the background.
      const outA = ga + a * (1 - ga);
      if (outA > 0) {
        r = (glyphColor[0] * ga + r * a * (1 - ga)) / outA;
        g = (glyphColor[1] * ga + g * a * (1 - ga)) / outA;
        b = (glyphColor[2] * ga + b * a * (1 - ga)) / outA;
      }
      const i = (py * size + px) * 4;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = Math.round(outA * 255);
    }
  }
  return png(size, buf);
}

writeFileSync(join(out, "icon.png"), render(1024, { background: true }));
// macOS template images: black + alpha; the OS tints them for light and dark menu bars.
writeFileSync(join(out, "trayTemplate.png"), render(16, { glyphColor: [0, 0, 0], glyphScale: 1.75 }));
writeFileSync(join(out, "trayTemplate@2x.png"), render(32, { glyphColor: [0, 0, 0], glyphScale: 1.75 }));
writeFileSync(join(out, "tray.png"), render(32, { background: true, inset: 0.02, glyphScale: 1.3 }));
writeFileSync(join(out, "tray@2x.png"), render(64, { background: true, inset: 0.02, glyphScale: 1.3 }));
console.log("icons written to", out);
