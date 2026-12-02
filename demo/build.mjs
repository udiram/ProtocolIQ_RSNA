// Post-production for the demo video: one timeline for the voice, the captions and the recorded picture.
//
//   node build.mjs scratch              stand-in voice from macOS `say`, to time a recording before the real one exists
//   node build.mjs voice <clip> [...]   the real voiceover (one file, or the clips in order): transcribed, matched line by line
//                                       to script.json, pauses tidied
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

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26, ...opts })?.toString() ?? "";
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

/** The voiceover, as one file or as several clips in script order (joined with a pause; nothing is added to the speech). */
function voice(files) {
  if (!files.length || files.some((f) => !fs.existsSync(f))) throw new Error("usage: node build.mjs voice <audio file> [more clips, in order]");
  const dir = path.join(WORK, "voice");
  fs.mkdirSync(dir, { recursive: true });
  const wav = path.join(dir, "raw.wav");
  // convert (and later transcribe) only when the source file is new
  const stamp = path.join(dir, "source.txt"), id = files.map((f) => `${path.resolve(f)} ${fs.statSync(f).size} ${fs.statSync(f).mtimeMs}`).join("\n");
  const json = path.join(dir, "raw.json");
  const fresh = !fs.existsSync(stamp) || fs.readFileSync(stamp, "utf8") !== id;
  if (fresh) {
    const fc = files.map((_, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono${i + 1 < files.length ? ",apad=pad_dur=2" : ""}[a${i}]`).join(";") +
      ";" + files.map((_, i) => `[a${i}]`).join("") + `concat=n=${files.length}:v=0:a=1[out]`;
    sh("ffmpeg", ["-y", "-v", "error", ...files.flatMap((f) => ["-i", f]), "-filter_complex", fc, "-map", "[out]", "-ac", "1", "-ar", "48000", wav]);
    fs.rmSync(json, { force: true }); fs.writeFileSync(stamp, id);
    files.forEach((f, i) => console.log(`clip ${i + 1}: ${path.basename(f)} ${dur(f).toFixed(1)} s`));
  }
  if (!fs.existsSync(json)) {
    console.log("transcribing (whisper, word timings)...");
    sh("whisper", [wav, "--model", process.env.WHISPER_MODEL || "small.en", "--language", "en", "--word_timestamps", "True",
      "--output_format", "json", "--output_dir", dir, "--initial_prompt", "ProtocolIQ, Cedar EHR, SIIM, FHIR, DICOMweb, CDS Hooks, eGFR, ACR, UW, ServiceRequest, Provenance, Hounsfield."], { stdio: "inherit" });
  }
  const heard = JSON.parse(fs.readFileSync(json, "utf8")).segments.flatMap((s) => s.words ?? []).map((w) => ({ w: w.word.trim(), start: w.start, end: w.end }));

  // Match the script to what was heard: one alignment over the whole take, then a re-read line is moved to its last reading.
  const lines = alignTake(heard);
  const missing = SCRIPT.filter((b) => !lines.some((l) => l.id === b.id)).map((b) => b.id);
  if (missing.length) console.log(`MISSING from the recording: lines ${missing.join(", ")}. The video would skip them; record them and run again.`);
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

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function spell(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + spell(n % 100) : "");
  return String(n);
}
/** Word -> comparable tokens: lower case, no punctuation, hyphens split, numbers spelled out ("250" -> two hundred fifty). */
const toks = (w) => w.toLowerCase().replace(/[’']/g, "").replace(/(\d+)/g, (d) => " " + spell(+d) + " ").split(/[^a-z0-9]+/).filter(Boolean);

/** Align the whole script to the whole transcript, then give each script word the time of the heard word it matched. */
function alignTake(heard) {
  const S = [], H = [];
  SCRIPT.forEach((b, bi) => words(b.text).forEach((w, wi) => toks(w).forEach((t) => S.push({ t, bi, wi }))));
  heard.forEach((h, hi) => toks(h.w).forEach((t) => H.push({ t, hi })));
  const { map } = lcs(S.map((x) => x.t), H.map((x) => x.t));

  const out = [];
  SCRIPT.forEach((b, bi) => {
    const idx = S.map((x, k) => k).filter((k) => S[k].bi === bi);
    let hits = idx.map((k) => map[k]).filter((m) => m != null);
    // read more than once? the line's opening words heard again before the next line starts -> align to the last reading
    const open = idx.slice(0, 4).map((k) => S[k].t).join(" ");
    const nextFirst = SCRIPT[bi + 1] ? S.findIndex((x) => x.bi === bi + 1) : -1;
    const stop = nextFirst >= 0 && map[nextFirst] != null ? map[nextFirst] : H.length;
    let again = -1;
    for (let j = (hits[0] ?? 0) + 1; j + 3 < stop; j++) if (H.slice(j, j + 4).map((x) => x.t).join(" ") === open) again = j;
    let local = idx.map((k) => map[k]);
    if (again > 0) {
      const re = lcs(idx.map((k) => S[k].t), H.slice(again, stop).map((x) => x.t)).map;
      local = re.map((m) => (m == null ? null : m + again));
      console.log(`line ${b.id}: read more than once, using the last reading`);
    }
    // drop stray matches far from the rest of the line (a common word paired with the wrong line)
    const t = local.map((m) => (m == null ? null : heard[H[m].hi].start));
    const real = t.filter((x) => x != null).sort((p, q) => p - q);
    const mid = real[Math.floor(real.length / 2)];
    const ws = words(b.text).map((w) => ({ w }));
    idx.forEach((k, n) => {
      if (local[n] == null || Math.abs(t[n] - mid) > 30) return;
      const h = heard[H[local[n]].hi], word = ws[S[k].wi];
      word.start = Math.min(word.start ?? h.start, h.start); word.end = Math.max(word.end ?? h.end, h.end);
    });
    const score = local.filter((m, n) => m != null && Math.abs(t[n] - mid) <= 30).length / idx.length;
    if (score < 0.3 || !ws.some((w) => w.start != null)) { console.log(`line ${b.id}: not found in the recording`); return; }
    // words matched out of order (a misheard word paired too late) would make the line run backwards: unset them
    for (let i = 1; i < ws.length; i++) if (ws[i].start != null) { const prev = ws.slice(0, i).reverse().find((x) => x.start != null); if (prev && ws[i].start < prev.end - 0.05) { delete ws[i].start; delete ws[i].end; } }
    fill(ws);
    out.push({ id: b.id, text: b.text, start: ws[0].start, end: ws.at(-1).end, words: ws, score });
  });
  return out;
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

const BADGE = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&display=block" rel="stylesheet">
<style>html,body{margin:0;background:transparent;font-family:Archivo,system-ui,sans-serif}
.b{display:inline-flex;align-items:center;gap:8px;padding:6px 11px;border-radius:3px;background:#1d2a34;color:#c4ced6;font-size:16px;font-weight:600;letter-spacing:.01em}
.b svg{width:16px;height:16px}</style></head><body><span class="b" id="b"><svg viewBox="0 0 24 24" fill="#c4ced6"><path d="M3 5l9 7-9 7zM12 5l9 7-9 7z"/></svg>Sped up while waiting</span></body></html>`;

async function renderChrome(caps, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: OUT_W, height: OUT_H } });
  const shot = async (html, f) => { await page.setContent(html, { waitUntil: "networkidle" }); await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: path.join(dir, f) }); };
  await shot(CHROME(""), "blank.png");
  for (let i = 0; i < caps.length; i++) await shot(CHROME(caps[i].text.replace(/&/g, "&amp;").replace(/</g, "&lt;")), `c${String(i).padStart(3, "0")}.png`);
  await page.setContent(BADGE, { waitUntil: "networkidle" }); await page.evaluate(() => document.fonts.ready);
  await page.locator("#b").screenshot({ path: path.join(dir, "fast.png"), omitBackground: true });
  await browser.close();
}

/* ------------------------------------------------------------------ picture */

/** Fit each recorded beat to its line: hold the last frame if it is short, speed it up (within limits) and trim if long. */
let CUTTING = false; // set while building a short cut: cutSkip applies (a beat that follows a different scene than in the full take)
function fitPicture(rec, track, total) {
  const { frames, beats, stoppedAt } = rec;
  const at = Object.fromEntries(beats.map((b, i) => [b.id, { t: b.t, z: beats[i + 1]?.t ?? stoppedAt }]));
  const lines = [], fast = [];
  let clock = 0, report = [];
  track.forEach((b, i) => {
    const a = i === 0 ? 0 : b.start - LEAD;
    const z = i + 1 < track.length ? track[i + 1].start - LEAD : total;
    const slot = z - a, beat = SCRIPT.find((x) => x.id === b.id);
    if (!at[b.id]) throw new Error(`beat ${b.id} is not in the recording`);
    // skipStart: drop the first seconds of a beat's recording (e.g. a page passing by with outdated text)
    const src = { ...at[b.id], t: at[b.id].t + ((CUTTING ? beat?.cutSkip : null) ?? beat?.skipStart ?? 0) };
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
    if (f > 1.05) fast.push({ a, z: a + Math.min(slot, V / f), f });
    clock += slot;
  });
  lines.push(lines.at(-2));
  console.log(report.join("\n"));
  return { list: lines.join("\n") + "\n", fast };
}

/** A shorter cut made of whole spoken lines: the same voice and recording, re-laid on a new timeline. */
function cutTrack(track, ids) {
  const pick = ids.map((id) => track.find((b) => b.id === id) ?? (() => { throw new Error(`line ${id} is not in the voice track`); })());
  return layout(pick.map((b) => {
    const off = b.start - b.src; // timeline -> source recording
    return { ...b, start: b.src, end: b.end - off, words: b.words.map((w) => ({ ...w, start: w.start - off, end: w.end - off })) };
  }));
}

async function video(mode = "voice", { ids = null, name = null } = {}) {
  const dir = path.join(WORK, mode);
  let { track, audio, total } = JSON.parse(fs.readFileSync(path.join(dir, "track.json"), "utf8"));
  const out = name ? path.join(dir, `${name}.mp4`) : mode === "voice" ? path.join(HERE, "ProtocolIQ_demo.mp4") : path.join(dir, "ProtocolIQ_demo_scratch.mp4");
  const srt = out.replace(/\.mp4$/, ".srt");
  const tmp = path.join(dir, name ?? "full");
  fs.mkdirSync(tmp, { recursive: true });
  CUTTING = !!ids;
  if (ids) {
    if (mode !== "voice") throw new Error("cuts are made from the real voice");
    track = cutTrack(track, ids);
    total = track.at(-1).end + TAIL;
    audio = path.join(tmp, "voice.wav");
    const raw = path.join(dir, "raw.wav");
    mix(track, (b) => ({ file: raw, from: b.src, to: b.src + (b.end - b.start) }), audio, total,
      ",highpass=f=70,afftdn=nf=-30,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,loudnorm=I=-16:TP=-1.5:LRA=9");
  }
  const rec = JSON.parse(fs.readFileSync(path.join(HERE, "frames", "frames.json"), "utf8"));
  const { list: picture, fast } = fitPicture(rec, track, total);
  fs.writeFileSync(path.join(tmp, "picture.txt"), picture);

  const caps = captions(track);
  fs.writeFileSync(srt, caps.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n"));
  const cdir = path.join(tmp, "chrome");
  await renderChrome(caps, cdir);
  const list = [];
  let t = 0;
  caps.forEach((c, i) => {
    if (c.start > t + 0.01) list.push(`file '${path.join(cdir, "blank.png")}'`, `duration ${(c.start - t).toFixed(4)}`);
    list.push(`file '${path.join(cdir, `c${String(i).padStart(3, "0")}.png`)}'`, `duration ${(c.end - Math.max(t, c.start)).toFixed(4)}`);
    t = c.end;
  });
  list.push(`file '${path.join(cdir, "blank.png")}'`, `duration ${Math.max(0.1, total - t).toFixed(4)}`, `file '${path.join(cdir, "blank.png")}'`);
  fs.writeFileSync(path.join(tmp, "chrome.txt"), list.join("\n") + "\n");

  // a quiet label while a wait plays faster than real time, so the speed-up is never hidden
  const when = fast.map((x) => `between(t,${x.a.toFixed(2)},${x.z.toFixed(2)})`).join("+") || "0";
  console.log("sped-up waits:", fast.map((x) => `${x.a.toFixed(1)}-${x.z.toFixed(1)}s x${x.f.toFixed(2)}`).join(", ") || "none");
  console.log("encoding", out);
  sh("ffmpeg", ["-y", "-v", "error", "-stats",
    "-f", "concat", "-safe", "0", "-i", path.join(tmp, "picture.txt"),
    "-f", "concat", "-safe", "0", "-i", path.join(tmp, "chrome.txt"),
    "-i", audio, "-loop", "1", "-i", path.join(cdir, "fast.png"),
    "-filter_complex",
    `[0:v]fps=${FPS},scale=${PAGE.w}:${PAGE.h}:flags=lanczos,setsar=1[pg];[1:v]fps=${FPS},scale=${OUT_W}:${OUT_H},format=rgb24[bg];` +
    `[bg][pg]overlay=${PAGE.x}:${PAGE.y}:shortest=0[base];` +
    `[base][3:v]overlay=x=${PAGE.x + PAGE.w}-w:y=${PAGE.y + PAGE.h + 14}:enable='${when}':shortest=1,format=yuv420p,fade=t=in:d=0.6,fade=t=out:st=${(total - 0.9).toFixed(2)}:d=0.9[v];` +
    `[2:a]afade=t=out:st=${(total - 0.9).toFixed(2)}:d=0.9[a]`,
    "-map", "[v]", "-map", "[a]", "-t", total.toFixed(2),
    "-c:v", "libx264", "-preset", "slow", "-crf", process.env.CRF || "21", "-tune", "stillimage", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log(`done: ${out} (${dur(out).toFixed(1)} s, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
}

const [cmd, arg, ...more] = process.argv.slice(2);
if (cmd === "scratch") scratch();
else if (cmd === "voice") voice([arg, ...more].filter(Boolean));
else if (cmd === "video") await video(arg);
else if (cmd === "cut") await video("voice", { ids: arg.split(","), name: more[0] || "cut" });
else console.log("usage: node build.mjs scratch | voice <clips...> | video [scratch|voice] | cut <ids,comma,separated> [name]");
