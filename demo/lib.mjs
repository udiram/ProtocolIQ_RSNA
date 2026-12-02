// Recorder helpers: a signed-in headless Chrome on the live site, a crisp frame capture (CDP screencast ->
// JPEG frames with timestamps), and on-page overlays for the video (cursor, captions, title cards).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SITE = "https://protocoliq-production-fc66474e.up.railway.app";
export const W = 1440, H = 810, DSF = 4 / 3; // 1920 x 1080 output with a UI large enough to read in a video

const OVERLAY = () => {
  if (window.__piq) return;
  const css = document.createElement("style");
  css.textContent = `
    #piq-cur{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:26px;height:26px;transform:translate(-100px,-100px);filter:drop-shadow(0 2px 5px rgba(11,20,27,.45))}
    #piq-rip{position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #1b2fcb;opacity:0}
    #piq-rip.go{animation:piqrip .5s ease-out}
    @keyframes piqrip{from{opacity:.9;transform:scale(.25)}to{opacity:0;transform:scale(1.15)}}
    #piq-cap{position:fixed;left:50%;z-index:2147483645;pointer-events:none;transform:translate(-50%,14px);opacity:0;transition:opacity .35s ease,transform .35s cubic-bezier(.22,1,.36,1);
      max-width:1040px;width:max-content;padding:12px 20px 14px;border-radius:4px;background:#0b141b;
      box-shadow:0 2px 6px rgba(11,20,27,.2),0 24px 60px -18px rgba(11,20,27,.6);font-family:Archivo,system-ui,sans-serif;text-align:left}
    #piq-cap.on{opacity:1;transform:translate(-50%,0)}
    #piq-cap .e{font-size:12px;font-weight:700;font-stretch:86%;letter-spacing:.08em;text-transform:uppercase;color:#ffd84d;margin-bottom:4px}
    #piq-cap .t{font-size:19px;line-height:1.36;font-weight:500;color:#eef2f4}
    #piq-cap .t b{color:#fff;font-weight:800}
    #piq-ring{position:fixed;left:0;top:0;z-index:2147483643;pointer-events:none;border:3px solid #ffd84d;border-radius:5px;opacity:0;
      box-shadow:0 0 0 2px rgba(11,20,27,.85),0 0 0 9999px rgba(11,20,27,0);transition:opacity .3s ease,box-shadow .45s ease,transform .45s cubic-bezier(.22,1,.36,1);transform:scale(1.04)}
    #piq-ring.on{opacity:1;transform:none;box-shadow:0 0 0 2px rgba(11,20,27,.85),0 0 0 9999px rgba(11,20,27,.16)}
    #piq-card{position:fixed;inset:0;z-index:2147483644;display:grid;place-items:center;opacity:0;pointer-events:none;transition:opacity .45s ease;
      background:#fff;font-family:Archivo,system-ui,sans-serif;color:#0b141b}
    #piq-card.on{opacity:1}
    #piq-card .in{width:1180px;max-width:calc(100% - 120px);text-align:left}
    #piq-card .in>*{opacity:0;transform:translateY(12px);transition:opacity .5s ease,transform .6s cubic-bezier(.22,1,.36,1)}
    #piq-card.on .in.go>*{opacity:1;transform:none}
    #piq-card.on .in.go>*:nth-child(2){transition-delay:.1s}#piq-card.on .in.go>*:nth-child(3){transition-delay:.2s}
    #piq-card.on .in.go>*:nth-child(4){transition-delay:.3s}#piq-card.on .in.go>*:nth-child(5){transition-delay:.4s}
    #piq-card .eyebrow{display:inline-block;font-size:14px;font-weight:700;font-stretch:86%;letter-spacing:.08em;text-transform:uppercase;color:#fff;background:#0b141b;padding:5px 9px;border-radius:2px}
    #piq-card h1{font-size:104px;line-height:1;font-weight:800;letter-spacing:-.04em;margin:26px 0 0;color:#1b2fcb}
    #piq-card h2{font-size:54px;line-height:1.08;font-weight:800;letter-spacing:-.03em;margin:18px 0 0;max-width:20ch}
    #piq-card p{font-size:25px;line-height:1.42;color:#2f3c47;margin:20px 0 0;max-width:38ch}
    #piq-card h2+p{max-width:60ch}
    #piq-card .sub{font-size:17px;color:#56636e;margin-top:36px}
    #piq-card .grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:40px;border:3px solid #0b141b}
    #piq-card .q{padding:16px 22px 22px;border-left:1px solid #a9b5be}
    #piq-card .q:first-child{border-left:0}
    #piq-card .q .n{font-size:14px;font-weight:700;font-stretch:86%;letter-spacing:.07em;text-transform:uppercase;border-bottom:3px solid #0b141b;padding-bottom:5px}
    #piq-card .q .h{font-size:26px;line-height:1.15;font-weight:800;letter-spacing:-.015em;margin-top:14px}
    #piq-card .q .s{font-size:17.5px;line-height:1.42;color:#2f3c47;margin-top:8px}
    #piq-card .stats{display:grid;grid-template-columns:repeat(4,1fr);margin-top:40px;border:3px solid #0b141b}
    #piq-card .st{padding:18px 20px 22px;border-left:1px solid #a9b5be}
    #piq-card .st:first-child{border-left:0}
    #piq-card .st .v{font-size:64px;line-height:1;font-weight:800;letter-spacing:-.03em}
    #piq-card .st .v em{font-style:normal;font-size:.5em;font-weight:700;color:#56636e;margin-left:6px;letter-spacing:0}
    #piq-card .st .l{font-size:16.5px;line-height:1.4;color:#2f3c47;margin-top:10px}
    #piq-card .logo{width:84px;height:84px;display:block}
  `;
  const add = () => {
    document.head.appendChild(css);
    const cur = document.createElement("div");
    cur.id = "piq-cur";
    cur.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5l15.5 9.2-6.9 1.5-3.6 6.3z" fill="#0b141b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    const rip = document.createElement("div"); rip.id = "piq-rip";
    const cap = document.createElement("div"); cap.id = "piq-cap"; cap.innerHTML = `<div class="e"></div><div class="t"></div>`;
    const card = document.createElement("div"); card.id = "piq-card"; card.innerHTML = `<div class="in"></div>`;
    const ring = document.createElement("div"); ring.id = "piq-ring";
    document.documentElement.append(ring, card, cap, rip, cur);
    window.addEventListener("mousemove", (e) => { cur.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 2}px)`; }, true);
    window.addEventListener("mousedown", (e) => {
      rip.style.left = e.clientX + "px"; rip.style.top = e.clientY + "px";
      rip.classList.remove("go"); void rip.offsetWidth; rip.classList.add("go");
    }, true);
    window.__piq = {
      cap(eyebrow, html, pos) {
        // "left": centred under the chart when the plugin or a source drawer fills the right side
        // "left": over the worklist column, clear of the open order and its approve bar
        cap.style.left = pos === "left" ? "190px" : "50%";
        cap.style.maxWidth = pos === "left" ? "336px" : "1040px";
        cap.style.top = pos === "top" ? "74px" : "auto";
        cap.style.bottom = pos === "top" ? "auto" : "30px";
        cap.querySelector(".e").textContent = eyebrow || "";
        cap.querySelector(".e").style.display = eyebrow ? "block" : "none";
        cap.querySelector(".t").innerHTML = html;
        cap.classList.add("on");
      },
      uncap() { cap.classList.remove("on"); },
      card(html) { const i = card.querySelector(".in"); i.classList.remove("go"); i.innerHTML = html; void card.offsetWidth; card.classList.add("on"); requestAnimationFrame(() => requestAnimationFrame(() => i.classList.add("go"))); },
      uncard() { card.classList.remove("on"); },
      cursor(show) { cur.style.display = show ? "block" : "none"; },
      ring(b, pad) {
        Object.assign(ring.style, { left: b.x - pad + "px", top: b.y - pad + "px", width: b.width + 2 * pad + "px", height: b.height + 2 * pad + "px" });
        ring.classList.remove("on"); void ring.offsetWidth; ring.classList.add("on");
      },
      unring() { ring.classList.remove("on"); },
    };
  };
  if (document.head && document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
};

/** How long each narration line runs (seconds), keyed by beat id: from timings.json when it exists. */
export function budgets(file = path.join(HERE, "timings.json")) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

export async function open({ record = true, framesDir = path.join(HERE, "frames") } = {}) {
  const ctx = await chromium.launchPersistentContext(path.join(HERE, "profile"), {
    // The screencast records the real window, so the scale factor is set on the browser (not emulated):
    // a 1440 x 810 page drawn at 4/3 gives 1920 x 1080 frames. 143 px is the headless window's own chrome.
    channel: "chrome", headless: true, viewport: null,
    args: [`--force-device-scale-factor=${DSF}`, `--window-size=${W},${H + 143}`, "--hide-scrollbars", "--force-color-profile=srgb"],
  });
  await ctx.addInitScript(OVERLAY);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const frames = [];
  let cdp = null, pending = Promise.resolve(), n = 0;
  if (record) {
    fs.rmSync(framesDir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });
    cdp = await ctx.newCDPSession(page);
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = `f${String(++n).padStart(6, "0")}.jpg`;
      frames.push({ t: metadata.timestamp, file });
      pending = pending.then(() => fs.promises.writeFile(path.join(framesDir, file), Buffer.from(data, "base64")));
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
  }
  const sleep = (ms) => page.waitForTimeout(ms);
  let mx = W / 2, my = H / 2;
  const beats = []; // { id, t } in epoch seconds, the clock the screencast frames use
  const plan = budgets();
  const api = {
    ctx, page, frames, sleep,
    async start() { if (cdp) await cdp.send("Page.startScreencast", { format: "jpeg", quality: 93, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 }); },
    async stop() {
      const stoppedAt = Date.now() / 1000; // frame timestamps are epoch seconds
      if (cdp) { await cdp.send("Page.stopScreencast").catch(() => {}); await sleep(300); await pending; }
      // concat list: each frame lasts until the next one arrives; the last one (a still end card sends no
      // further frames) lasts until the recording was stopped
      const lines = [];
      for (let i = 0; i < frames.length; i++) {
        const d = i + 1 < frames.length ? Math.max(0.001, frames[i + 1].t - frames[i].t) : Math.min(8, Math.max(0.6, stoppedAt - frames[i].t));
        lines.push(`file '${frames[i].file}'`, `duration ${d.toFixed(4)}`);
      }
      if (frames.length) lines.push(`file '${frames.at(-1).file}'`);
      if (!cdp) { await ctx.close(); return 0; }
      fs.writeFileSync(path.join(framesDir, "frames.txt"), lines.join("\n") + "\n");
      fs.writeFileSync(path.join(framesDir, "frames.json"), JSON.stringify({ frames, beats, stoppedAt }));
      await ctx.close();
      return frames.length ? frames.at(-1).t - frames[0].t : 0;
    },
    cap: (eyebrow, html, pos) => page.evaluate(([e, h, p]) => window.__piq.cap(e, h, p), [eyebrow, html, pos]),
    uncap: () => page.evaluate(() => window.__piq.uncap()),
    async card(html, ms) { await page.evaluate((h) => window.__piq.card(h), html); await sleep(ms); },
    async uncard() { await page.evaluate(() => window.__piq.uncard()); await sleep(650); },
    cursor: (show) => page.evaluate((s) => window.__piq.cursor(s), show),
    /** Run one narration beat: mark where it starts, do its actions, then hold until its line would be finished. */
    async beat(id, fn, { min = 2.5 } = {}) {
      const t = Date.now() / 1000;
      beats.push({ id, t });
      console.log(`${id}  ${(t - (beats[0]?.t ?? t)).toFixed(1)}s`);
      try { await fn(); } catch (e) {
        await page.screenshot({ path: path.join(HERE, "work", `fail-${id}.png`) }).catch(() => {});
        throw e;
      }
      const want = process.env.FAST === "1" ? 0 : Math.max(min, plan[id] ?? 4);
      const left = want - (Date.now() / 1000 - t);
      if (left > 0) await sleep(left * 1000);
      else if (left < -0.5) console.log(`   ${id} ran ${(-left).toFixed(1)} s over its line`);
    },
    /** Outline an element (yellow ring, page dimmed slightly around it). */
    async ring(locator, { pad = 6, ms = 0 } = {}) {
      const b = await locator.boundingBox();
      if (b) await page.evaluate(([bb, p]) => window.__piq.ring(bb, p), [b, pad]);
      if (ms) await sleep(ms);
    },
    unring: () => page.evaluate(() => window.__piq.unring()),
    /** Glide the pointer to a point (eased), like a hand would. */
    async glide(x, y, ms = 650) {
      const steps = Math.max(12, Math.round(ms / 16));
      const x0 = mx, y0 = my;
      for (let i = 1; i <= steps; i++) {
        const k = i / steps, e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e);
        await sleep(ms / steps);
      }
      mx = x; my = y;
    },
    async to(locator, { ms = 650, dx = 0, dy = 0 } = {}) {
      await locator.scrollIntoViewIfNeeded({ timeout: 15000 }).catch(() => {});
      let b = await locator.boundingBox();
      // sticky bars (the app header, the approve bar) can cover an element the browser calls visible: centre it
      if (b && (b.y < 80 || b.y + Math.min(b.height, 60) > H - 110)) {
        await locator.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" })).catch(() => {});
        await sleep(600);
        b = await locator.boundingBox();
      }
      if (!b) throw new Error("not visible: " + locator);
      await api.glide(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, ms);
    },
    async click(locator, opts = {}) {
      await api.to(locator, opts);
      await sleep(140);
      await page.mouse.down(); await sleep(70); await page.mouse.up();
      await sleep(opts.after ?? 350);
    },
    async wheel(dy, { steps = 14, ms = 700 } = {}) {
      for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy / steps); await sleep(ms / steps); }
    },
    async type(text, delay = 26) { await page.keyboard.type(text, { delay }); },
    async go(hash, settle = 900) { await page.evaluate((h) => { location.hash = h; }, hash); await sleep(settle); },
  };
  return api;
}
