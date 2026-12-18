// Turns the recorded frames (demo/record.cjs) and the audio in demo/out/audio into
// demo/out/lokal-demo.mp4: 1920×1080, 30 fps, voiceover over ducked music, with sound effects
// at the moments the recorder logged. Needs ffmpeg on PATH.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "out");
const AUDIO = path.join(OUT, "audio");
const { total, frames, events } = JSON.parse(fs.readFileSync(path.join(OUT, "timeline.json"), "utf8"));
const seconds = total / 1000;

// Frames arrive at an uneven rate; the concat list gives each its real on-screen duration.
const list = [];
frames.forEach((f, i) => {
  const next = i + 1 < frames.length ? frames[i + 1].t : total;
  list.push(`file '${f.file}'`, `duration ${((next - f.t) / 1000).toFixed(4)}`);
});
list.push(`file '${frames[frames.length - 1].file}'`);
const listFile = path.join(OUT, "frames.txt");
fs.writeFileSync(listFile, list.join("\n") + "\n");

const inputs = ["-f", "concat", "-safe", "0", "-i", listFile, "-i", path.join(AUDIO, "music.mp3")];
const filters = [];
const voice = [];
const fx = [];
let input = 2;

events.vo.forEach((at, i) => {
  if (at == null) return;
  inputs.push("-i", path.join(AUDIO, `vo${i + 1}.wav`));
  filters.push(`[${input}:a]aresample=48000,adelay=${Math.round(at)}:all=1[vo${i}]`);
  voice.push(`[vo${i}]`);
  input++;
});

const effects = { click: 0.28, whoosh: 0.45, chime: 0.5 };
for (const [name, volume] of Object.entries(effects)) {
  for (const at of events[name]) {
    inputs.push("-i", path.join(AUDIO, `${name}.mp3`));
    const label = `fx${fx.length}`;
    filters.push(`[${input}:a]aresample=48000,volume=${volume},adelay=${Math.round(at)}:all=1[${label}]`);
    fx.push(`[${label}]`);
    input++;
  }
}

// Voice: one track, slightly compressed. A copy keys the ducking of the music.
filters.push(`${voice.join("")}amix=inputs=${voice.length}:normalize=0,acompressor=threshold=0.25:ratio=2:attack=5:release=150,volume=2.1,asplit=2[voice][key]`);
filters.push(
  `[1:a]aresample=48000,atrim=0:${seconds.toFixed(2)},volume=0.2,afade=t=in:d=1.2,afade=t=out:st=${(seconds - 3).toFixed(2)}:d=3[music]`
);
filters.push(`[music][key]sidechaincompress=threshold=0.02:ratio=5:attack=40:release=500:makeup=1[ducked]`);
filters.push(`[ducked][voice]${fx.join("")}amix=inputs=${2 + fx.length}:normalize=0,alimiter=limit=0.89:level=false[aout]`);
filters.push(`[0:v]scale=1920:1080:flags=lanczos,fps=30,format=yuv420p[vout]`);

const target = path.join(OUT, "lokal-demo.mp4");
const args = [
  "-y", "-hide_banner", "-loglevel", "error",
  ...inputs,
  "-filter_complex", filters.join(";"),
  "-map", "[vout]", "-map", "[aout]",
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-tune", "stillimage",
  "-c:a", "aac", "-b:a", "192k",
  "-movflags", "+faststart",
  "-t", seconds.toFixed(2),
  target,
];
const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`wrote ${target} (${seconds.toFixed(1)}s)`);
