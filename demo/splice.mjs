// Splices a re-take of the opening (lines 01-05, recorded with UNTIL=05 FRAMES=work/frames-open) in front of the
// main take in frames/, which keeps everything from line 06 on. The cut falls where line 06 begins.
import fs from "node:fs";
import path from "node:path";
import { HERE } from "./lib.mjs";

const FR = path.join(HERE, "frames"), OPEN = path.join(HERE, process.argv[2] || "work/frames-open");
const main = JSON.parse(fs.readFileSync(path.join(FR, "frames.json"), "utf8"));
const open = JSON.parse(fs.readFileSync(path.join(OPEN, "frames.json"), "utf8"));
const b06 = main.beats.find((b) => b.id === "06").t;
const delta = main.beats.find((b) => b.id === "01").t - open.beats.find((b) => b.id === "01").t;
const head = open.frames.map((f) => ({ t: f.t + delta, file: "o" + f.file })).filter((f) => f.t < b06);
for (const f of head) fs.copyFileSync(path.join(OPEN, f.file.slice(1)), path.join(FR, f.file));
// SKIP=<s>: drop the main take's first seconds of line 06 (e.g. a list still loading) and hold the re-take's last frame instead
const skip = Number(process.env.SKIP || 0);
const tail = main.frames.filter((f) => f.t >= b06 + skip);
const carry = skip ? { t: b06, file: head.at(-1).file } : main.frames.filter((f) => f.t < b06).at(-1);
const beats = [...open.beats.filter((b) => ["01", "02", "03", "04", "05"].includes(b.id)).map((b) => ({ id: b.id, t: b.t + delta })), ...main.beats.filter((b) => b.t >= b06)];
fs.writeFileSync(path.join(FR, "frames.json"), JSON.stringify({ ...main, frames: [...head, ...(carry ? [{ ...carry, t: skip ? b06 : b06 - 0.001 }] : []), ...tail], beats }));
const o5 = open.beats.find((b) => b.id === "05").t + delta;
console.log(`spliced ${head.length} re-take frames (01-05) + ${tail.length} main frames; re-take line 05 ran ${(b06 - o5).toFixed(1)} s before line 06`);
