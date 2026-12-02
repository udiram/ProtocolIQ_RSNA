// Re-renders the closing cards (lines 25-26) without the live site and splices them into frames/ in place of the
// recorded ones, keeping the recording's timing. Used when only card text changes after a capture (e.g. the site URL).
import fs from "node:fs";
import path from "node:path";
import { open, OVERLAY, SITE, HERE } from "./lib.mjs";
import { card24, card25, card26 } from "./cards.mjs";

const FR = path.join(HERE, "frames"), PATCH = path.join(HERE, "work", "frames-patch");
const orig = JSON.parse(fs.readFileSync(path.join(FR, "frames.json"), "utf8"));
const ev = { correct: 20, total: 20, cited: 20, ...(JSON.parse(process.env.EVAL || "{}")) };

const r = await open({ framesDir: PATCH });
const { page, beat, sleep } = r;
await page.setContent(`<!doctype html><html><head><link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&display=block" rel="stylesheet"></head><body style="margin:0;background:#fff"></body></html>`, { waitUntil: "networkidle" });
await page.evaluate(OVERLAY);
await page.evaluate(() => document.fonts.ready);
await r.cursor(false);
await r.card(card24(ev), 1500); // the state line 25 starts from
await r.start();
await beat("25", () => r.card(card25(SITE), 0));
await beat("26", () => r.card(card26(SITE), 0));
await r.stop();

const patch = JSON.parse(fs.readFileSync(path.join(PATCH, "frames.json"), "utf8"));
const b25 = orig.beats.find((b) => b.id === "25").t, delta = b25 - patch.beats.find((b) => b.id === "25").t;
const keep = orig.frames.filter((f) => f.t < b25 && !f.file.startsWith("p"));
const added = patch.frames.filter((f) => f.t + delta >= b25).map((f) => {
  fs.copyFileSync(path.join(PATCH, f.file), path.join(FR, "p" + f.file));
  return { t: f.t + delta, file: "p" + f.file };
});
const beats = [...orig.beats.filter((b) => b.t < b25), ...patch.beats.map((b) => ({ id: b.id, t: b.t + delta }))];
fs.writeFileSync(path.join(FR, "frames.json"), JSON.stringify({ frames: [...keep, ...added], beats, stoppedAt: patch.stoppedAt + delta }));
console.log(`spliced: ${keep.length} recorded frames + ${added.length} re-rendered (lines 25-26) for ${SITE}`);
