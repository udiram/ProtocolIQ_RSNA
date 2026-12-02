// Post-production for the demo video: one timeline for the voice, the captions and the recorded picture.
//
//   node build.mjs scratch              stand-in voice from macOS `say`, to time a recording before the real one exists
//   node build.mjs voice <audio file>   the real voiceover: transcribed, matched line by line to script.json, pauses tidied
//   node build.mjs video [scratch|voice] frames/ + that voice + captions -> the finished mp4 (and an .srt)
//
// `scratch` and `voice` also write timings.json (seconds per line), which record.mjs reads so that each part of the
// walkthrough stays on screen exactly as long as its line. Record after the voice exists for the tightest fit.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { HERE } from "./lib.mjs";

const SCRIPT = JSON.parse(fs.readFileSync(path.join(HERE, "script.json"), "utf8")).beats;
const WORK = path.join(HERE, "work");
const FPS = 30, OUT_W = 1920, OUT_H = 1080;
const PAGE = { x: 112, y: 22, w: 1696, h: 954 }; // the recorded page, framed; captions sit in the band beneath it
const LEAD = 0.3;  // picture changes this long before its line starts
const GAP = 0.6;   // pause between lines
const TAIL = 2.4;  // end card hold after the last line

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26, ...opts }).toString();
const dur = (f) => parseFloat(sh("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));
const words = (text) => text.split(/\s+/).filter(Boolean);
const norm = (w) => w.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]/g, "");

/* ------------------------------------------------------------------ timeline */

/** Lay the lines on a timeline: each line keeps its own read time, the pauses between are made even. */
function layout(lines) {
  let t = 1.0;
  const out = [];
  for (const l of lines) {
    const shift = t - l.start;
    out.push({ ...l, start: l.start + shift, end: l.end + shift, src: l.start, words: l.words.map((w) => ({ ...w, start: w.start + shift, end: w.end + shift })) });
    t = l.end + shift + (l.gap ?? GAP);
  }
  return out;
}

/** Seconds each line owns on screen (from just before it starts to just before the next one), for record.mjs. */
function timings(track) {
  const o = {};
  track.forEach((b, i) => {
    const a = i === 0 ? 0 : b.start - LEAD;
    const z = i + 1 < track.length ? track[i + 1].start - LEAD : b.end + TAIL;
    o[b.id] = +(z - a).toFixed(2);
  });
  return o;
}

function save(mode, track, audio) {
  const dir = path.join(WORK, mode);
  fs.writeFileSync(path.join(dir, "track.json"), JSON.stringify({ track, audio, total: track.at(-1).end + TAIL }, null, 1));
  fs.writeFileSync(path.join(HERE, "timings.json"), JSON.stringify(timings(track), null, 1) + "\n");
  const total = track.at(-1).end + TAIL;
  console.log(`${mode}: ${track.length} lines, ${total.toFixed(1)} s (${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}). timings.json written.`);
}

/** Mix the lines onto one track at their timeline positions (each cut from its source file). */
function mix(track, srcOf, out, total, filters = "") {
  const inputs = [], parts = [];
  track.forEach((b, i) => {
    const s = srcOf(b);
    inputs.push("-i", s.file);
    const ms = Math.round(b.start * 1000);
    parts.push(`[${i}:a]atrim=${s.from.toFixed(3)}:${s.to.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st=${(s.to - s.from - 0.06).toFixed(3)}:d=0.06,adelay=${ms}|${ms}[a${i}]`);
  });
  const fc = parts.join(";") + ";" + track.map((_, i) => `[a${i}]`).join("") + `amix=inputs=${track.length}:normalize=0,apad,atrim=0:${total.toFixed(3)}${filters}[out]`;
  sh("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", fc, "-map", "[out]", "-ar", "48000", "-ac", "1", out]);
}

/* ------------------------------------------------------------------ scratch voice */

function scratch() {
  const dir = path.join(WORK, "scratch");
  fs.mkdirSync(dir, { recursive: true });
  const lines = SCRIPT.map((b) => {
    const f = path.join(dir, `${b.id}.aiff`);
    sh("say", ["-v", "Samantha", "-r", "168", "-o", f, b.text]);
    const d = dur(f);
    // no word times from `say`: spread the words over the line by length (fine for a stand-in)
    const ws = words(b.text), total = ws.reduce((n, w) => n + w.length + 1, 0);
    let c = 0;
    const timed = ws.map((w) => { const s = 0.1 + (c / total) * (d - 0.2); c += w.length + 1; return { w, start: s, end: 0.1 + (c / total) * (d - 0.2) }; });
    return { id: b.id, text: b.text, start: 0, end: d, file: f, words: timed };
  });
  const track = layout(lines);
  const total = track.at(-1).end + TAIL;
  mix(track, (b) => ({ file: b.file, from: 0, to: b.end - b.start }), path.join(dir, "voice.wav"), total);
  save("scratch", track, path.join(dir, "voice.wav"));
}

/* ------------------------------------------------------------------ the real voice */

function voice(file) {
  if (!file || !fs.existsSync(file)) throw new Error("usage: node build.mjs voice <audio file>");
  const dir = path.join(WORK, "voice");
  fs.mkdirSync(dir, { recursive: true });
  const wav = path.join(dir, "raw.wav");
  sh("ffmpeg", ["-y", "-v", "error", "-i", file, "-ac", "1", "-ar", "48000", wav]);
  const json = path.join(dir, "raw.json");
  if (!fs.existsSync(json) || fs.statSync(json).mtimeMs < fs.statSync(wav).mtimeMs) {
    console.log("transcribing (whisper, word timings)...");
    sh("whisper", [wav, "--model", process.env.WHISPER_MODEL || "small.en", "--language", "en", "--word_timestamps", "True",
      "--output_format", "json", "--output_dir", dir, "--initial_prompt", "ProtocolIQ, Cedar EHR, SIIM, FHIR, DICOMweb, CDS Hooks, eGFR, ACR, UW, ServiceRequest, Provenance, Hounsfield."], { stdio: "inherit" });
  }
  const heard = JSON.parse(fs.readFileSync(json, "utf8")).segments.flatMap((s) => s.words ?? []).map((w) => ({ w: w.word.trim(), start: w.start, end: w.end }));

  // Match the script to what was heard. If a line was read more than once, the last reading wins.
  const lines = [];
  let from = 0;
  for (const b of SCRIPT) {
    const ws = words(b.text);
    const best = matchLine(ws.map(norm), heard.map((h) => norm(h.w)), from);
    if (!best) { console.log(`line ${b.id}: not found in the recording`); continue; }
    const timed = ws.map((w, k) => ({ w, ...(best.map[k] != null ? { start: heard[best.map[k]].start, end: heard[best.map[k]].end } : {}) }));
    fill(timed);
    lines.push({ id: b.id, text: b.text, start: timed[0].start, end: timed.at(-1).end, words: timed, score: best.score });
    from = best.last + 1;
  }
  const weak = lines.filter((l) => l.score < 0.7);
  if (weak.length) console.log("check these lines (low match):", weak.map((l) => `${l.id} ${(l.score * 100).toFixed(0)}%`).join(", "));

  // Keep each line's own pacing, cut it with a little air, and even out the pauses between lines.
  const cut = lines.map((l) => ({ ...l, from: Math.max(0, l.start - 0.12), to: l.end + 0.22 }));
  const track = layout(cut.map((l) => ({ ...l, start: l.from, end: l.to })));
  const total = track.at(-1).end + TAIL;
  const out = path.join(dir, "voice.wav");
  mix(track, (b) => ({ file: wav, from: b.src, to: b.src + (b.end - b.start) }), out, total,
    ",highpass=f=70,afftdn=nf=-30,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,loudnorm=I=-16:TP=-1.5:LRA=9");
  save("voice", track, out);
}

/** Best place for one script line in the transcript, searching forward from `from` (the later of two equal readings wins). */
function matchLine(want, heard, from) {
  let best = null;
  const span = want.length;
  for (let s = from; s < heard.length; s++) {
    if (heard[s] !== want[0] && heard[s] !== want[1] && heard[s] !== want[2]) continue;
    const win = heard.slice(s, s + Math.round(span * 1.6) + 4);
    const { map, hits, last } = lcs(want, win);
    const score = hits / span;
    if (score >= 0.6 && (!best || score >= best.score - 0.05)) best = { score, map: map.map((m) => (m == null ? null : m + s)), last: last + s };
    if (best && s > best.last + 3 * span) break; // a re-read comes right after the first try
  }
  return best;
}

function lcs(a, b) {
  const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const map = Array(n).fill(null);
  let i = 0, j = 0, last = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { map[i] = j; last = j; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  return { map, hits: L[0][0], last };
}

/** Give unmatched words (numbers read as words, names) times between their matched neighbours. */
function fill(ws) {
  for (let i = 0; i < ws.length; i++) {
    if (ws[i].start != null) continue;
    let j = i; while (j < ws.length && ws[j].start == null) j++;
    const a = i > 0 ? ws[i - 1].end : (ws[j]?.start ?? 0) - 0.3 * (j - i);
    const z = j < ws.length ? ws[j].start : a + 0.3 * (j - i);
    for (let k = i; k < j; k++) { ws[k].start = a + ((z - a) * (k - i)) / (j - i); ws[k].end = a + ((z - a) * (k - i + 1)) / (j - i); }
    i = j - 1;
  }
}

/* ------------------------------------------------------------------ captions */

/** Split each line into captions of at most two short rows, breaking at punctuation where possible. */
function captions(track, max = 84) {
  const caps = [];
  for (const b of track) {
    let cur = [];
    const flush = () => { if (cur.length) caps.push({ text: cur.map((w) => w.w).join(" "), start: cur[0].start - 0.05, end: cur.at(-1).end + 0.25 }); cur = []; };
    b.words.forEach((w, i) => {
      const len = cur.reduce((n, x) => n + x.w.length + 1, 0) + w.w.length;
      if (cur.length && len > max) flush();
      cur.push(w);
      const endsClause = /[.?!:]$/.test(w.w) || (/[,;]$/.test(w.w) && len > max * 0.55);
      if (endsClause && i < b.words.length - 1) flush();
    });
    flush();
  }
  // a caption stays up until the next one if the gap is short
  for (let i = 0; i + 1 < caps.length; i++) if (caps[i + 1].start - caps[i].end < 0.7) caps[i].end = caps[i + 1].start;
  return caps;
}

const srtTime = (t) => { const ms = Math.round(t * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };

const CHROME = (text) => `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&display=block" rel="stylesheet">
<style>
  html,body{margin:0;width:${OUT_W}px;height:${OUT_H}px;background:#0b141b;overflow:hidden;font-family:Archivo,system-ui,sans-serif}
  .frame{position:absolute;left:${PAGE.x - 1}px;top:${PAGE.y - 1}px;width:${PAGE.w + 2}px;height:${PAGE.h + 2}px;background:#26323c;border-radius:3px}
  .band{position:absolute;left:0;right:0;top:${PAGE.y + PAGE.h}px;bottom:0;display:flex;align-items:center;justify-content:center}
  .cap{max-width:1280px;text-align:center;color:#f4f7f8;font-size:33px;line-height:1.22;font-weight:500;letter-spacing:-.005em;text-wrap:balance}
  .mark{position:absolute;left:${PAGE.x}px;top:${PAGE.y + PAGE.h}px;bottom:0;display:flex;align-items:center;gap:10px;color:#8796a2;font-size:16px;font-weight:700;letter-spacing:.01em}
  .mark svg{width:22px;height:22px}
</style></head><body><div class="frame"></div>
<div class="mark"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="5" fill="#1b2fcb"/><circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="16" cy="16" r="3" fill="#fff"/></svg>ProtocolIQ</div>
<div class="band"><div class="cap">${text}</div></div></body></html>`;

async function renderChrome(caps, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: OUT_W, height: OUT_H } });
  const shot = async (html, f) => { await page.setContent(html, { waitUntil: "networkidle" }); await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: path.join(dir, f) }); };
  await shot(CHROME(""), "blank.png");
  for (let i = 0; i < caps.length; i++) await shot(CHROME(caps[i].text.replace(/&/g, "&amp;").replace(/</g, "&lt;")), `c${String(i).padStart(3, "0")}.png`);
  await browser.close();
}

/* ------------------------------------------------------------------ picture */

/** Fit each recorded beat to its line: hold the last frame if it is short, speed it up (within limits) and trim if long. */
function fitPicture(rec, track, total) {
  const { frames, beats, stoppedAt } = rec;
  const at = Object.fromEntries(beats.map((b, i) => [b.id, { t: b.t, z: beats[i + 1]?.t ?? stoppedAt }]));
  const lines = [];
  let clock = 0, report = [];
  track.forEach((b, i) => {
    const a = i === 0 ? 0 : b.start - LEAD;
    const z = i + 1 < track.length ? track[i + 1].start - LEAD : total;
    const slot = z - a, src = at[b.id];
    if (!src) throw new Error(`beat ${b.id} is not in the recording`);
    const V = src.z - src.t;
    const maxSpeed = SCRIPT.find((s) => s.id === b.id)?.maxSpeed ?? 1.2;
    const f = V > slot ? Math.min(V / slot, maxSpeed) : 1;
    let k = frames.findIndex((fr) => fr.t > src.t) - 1;
    if (k < 0) k = 0;
    let used = 0;
    while (used < slot - 1e-3) {
      const fr = frames[k];
      const next = frames[k + 1];
      const from = Math.max(fr.t, src.t), to = next ? Math.min(next.t, src.z) : src.z;
      let d = Math.max(0, to - from) / f;
      const last = !next || next.t >= src.z;
      if (last || used + d > slot) d = slot - used;
      if (d > 0) lines.push(`file '${path.join(HERE, "frames", fr.file)}'`, `duration ${d.toFixed(4)}`);
      used += d;
      if (last) break;
      k++;
    }
    report.push(`${b.id} line ${slot.toFixed(1)}s  rec ${V.toFixed(1)}s${f > 1 ? `  x${f.toFixed(2)}` : ""}${V / f > slot + 0.2 ? `  trimmed ${(V / f - slot).toFixed(1)}s` : ""}${V < slot - 0.2 ? `  held ${(slot - V).toFixed(1)}s` : ""}`);
    clock += slot;
  });
  lines.push(lines.at(-2));
  console.log(report.join("\n"));
  return lines.join("\n") + "\n";
}

async function video(mode = "voice") {
  const dir = path.join(WORK, mode);
  const { track, audio, total } = JSON.parse(fs.readFileSync(path.join(dir, "track.json"), "utf8"));
  const rec = JSON.parse(fs.readFileSync(path.join(HERE, "frames", "frames.json"), "utf8"));
  fs.writeFileSync(path.join(dir, "picture.txt"), fitPicture(rec, track, total));

  const caps = captions(track);
  fs.writeFileSync(path.join(HERE, mode === "voice" ? "ProtocolIQ_demo.srt" : path.join("work", "scratch", "captions.srt")),
    caps.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n"));
  const cdir = path.join(dir, "chrome");
  await renderChrome(caps, cdir);
  const list = [];
  let t = 0;
  caps.forEach((c, i) => {
    if (c.start > t + 0.01) list.push(`file '${path.join(cdir, "blank.png")}'`, `duration ${(c.start - t).toFixed(4)}`);
    list.push(`file '${path.join(cdir, `c${String(i).padStart(3, "0")}.png`)}'`, `duration ${(c.end - Math.max(t, c.start)).toFixed(4)}`);
    t = c.end;
  });
  list.push(`file '${path.join(cdir, "blank.png")}'`, `duration ${Math.max(0.1, total - t).toFixed(4)}`, `file '${path.join(cdir, "blank.png")}'`);
  fs.writeFileSync(path.join(dir, "chrome.txt"), list.join("\n") + "\n");

  const out = mode === "voice" ? path.join(HERE, "ProtocolIQ_demo.mp4") : path.join(dir, "ProtocolIQ_demo_scratch.mp4");
  console.log("encoding", out);
  sh("ffmpeg", ["-y", "-v", "error", "-stats",
    "-f", "concat", "-safe", "0", "-i", path.join(dir, "picture.txt"),
    "-f", "concat", "-safe", "0", "-i", path.join(dir, "chrome.txt"),
    "-i", audio,
    "-filter_complex",
    `[0:v]fps=${FPS},scale=${PAGE.w}:${PAGE.h}:flags=lanczos,setsar=1[pg];[1:v]fps=${FPS},scale=${OUT_W}:${OUT_H},format=rgb24[bg];` +
    `[bg][pg]overlay=${PAGE.x}:${PAGE.y}:shortest=0,format=yuv420p,fade=t=in:d=0.6,fade=t=out:st=${(total - 0.9).toFixed(2)}:d=0.9[v];` +
    `[2:a]afade=t=out:st=${(total - 0.9).toFixed(2)}:d=0.9[a]`,
    "-map", "[v]", "-map", "[a]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-tune", "stillimage", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log(`done: ${out} (${dur(out).toFixed(1)} s)`);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "scratch") scratch();
else if (cmd === "voice") voice(arg);
else if (cmd === "video") await video(arg);
else console.log("usage: node build.mjs scratch | voice <file> | video [scratch|voice]");
