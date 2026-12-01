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
    #piq-cur{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:26px;height:26px;transform:translate(-100px,-100px);filter:drop-shadow(0 2px 6px rgba(0,0,0,.65))}
    #piq-rip{position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:2px solid #6ea8ff;opacity:0}
    #piq-rip.go{animation:piqrip .5s ease-out}
    @keyframes piqrip{from{opacity:.9;transform:scale(.25)}to{opacity:0;transform:scale(1.15)}}
    #piq-cap{position:fixed;left:50%;z-index:2147483645;pointer-events:none;transform:translate(-50%,14px);opacity:0;transition:opacity .35s ease,transform .35s cubic-bezier(.22,1,.36,1);
      max-width:1040px;width:max-content;padding:13px 22px 14px;border-radius:16px;background:rgba(9,11,17,.93);border:1px solid rgba(110,168,255,.38);
      box-shadow:0 18px 60px -12px rgba(0,0,0,.85),0 0 0 1px rgba(0,0,0,.4);font-family:Geist,system-ui,sans-serif;text-align:center;backdrop-filter:blur(8px)}
    #piq-cap.on{opacity:1;transform:translate(-50%,0)}
    #piq-cap .e{font-size:11.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#6ea8ff;margin-bottom:3px}
    #piq-cap .t{font-size:19px;line-height:1.38;font-weight:500;color:#f2f4f8;letter-spacing:-.005em}
    #piq-cap .t b{color:#fff;font-weight:650}
    #piq-card{position:fixed;inset:0;z-index:2147483644;display:grid;place-items:center;opacity:0;pointer-events:none;transition:opacity .5s ease;
      background:radial-gradient(900px 520px at 50% 38%,rgba(61,134,255,.16),transparent 70%),radial-gradient(700px 400px at 78% 92%,rgba(62,207,142,.07),transparent 70%),#090a0e;
      font-family:Geist,system-ui,sans-serif;color:#eceef3}
    #piq-card.on{opacity:1}
    #piq-card .in{max-width:1120px;padding:0 48px;text-align:center}
    #piq-card .in>*{opacity:0;transform:translateY(14px);transition:opacity .6s ease,transform .7s cubic-bezier(.22,1,.36,1)}
    #piq-card.on .in>*{opacity:1;transform:none}
    #piq-card.on .in>*:nth-child(2){transition-delay:.12s}#piq-card.on .in>*:nth-child(3){transition-delay:.24s}
    #piq-card.on .in>*:nth-child(4){transition-delay:.36s}#piq-card.on .in>*:nth-child(5){transition-delay:.48s}
    #piq-card .eyebrow{font-size:14px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:#6ea8ff}
    #piq-card h1{font-size:84px;line-height:1;font-weight:650;letter-spacing:-.045em;margin:22px 0 0}
    #piq-card h1 i{font-style:normal;color:#6ea8ff}
    #piq-card h2{font-size:46px;line-height:1.12;font-weight:620;letter-spacing:-.03em;margin:18px 0 0}
    #piq-card p{font-size:23px;line-height:1.45;color:#b9bdc9;margin:20px auto 0;max-width:900px}
    #piq-card .sub{font-size:16px;color:#8a8d99;margin-top:34px;letter-spacing:.02em}
    #piq-card .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-top:40px;text-align:left}
    #piq-card .q{border:1px solid #2a2d38;background:rgba(255,255,255,.025);border-radius:18px;padding:22px 24px}
    #piq-card .q .n{font-size:12.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:#6ea8ff}
    #piq-card .q .h{font-size:25px;font-weight:620;letter-spacing:-.02em;margin-top:8px;color:#fff}
    #piq-card .q .s{font-size:15.5px;line-height:1.45;color:#9a9daa;margin-top:8px}
    #piq-card .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:44px}
    #piq-card .st{border:1px solid #2a2d38;background:rgba(255,255,255,.025);border-radius:18px;padding:24px 18px}
    #piq-card .st .v{font-family:"Geist Mono",ui-monospace,monospace;font-size:50px;font-weight:600;letter-spacing:-.04em;color:#fff}
    #piq-card .st .v em{font-style:normal;color:#3ecf8e}
    #piq-card .st .l{font-size:15px;line-height:1.4;color:#9a9daa;margin-top:8px}
    #piq-card .logo{width:92px;height:92px;margin:0 auto;display:block}
  `;
  const add = () => {
    document.head.appendChild(css);
    const cur = document.createElement("div");
    cur.id = "piq-cur";
    cur.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5l15.5 9.2-6.9 1.5-3.6 6.3z" fill="#fff" stroke="#0b0c10" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    const rip = document.createElement("div"); rip.id = "piq-rip";
    const cap = document.createElement("div"); cap.id = "piq-cap"; cap.innerHTML = `<div class="e"></div><div class="t"></div>`;
    const card = document.createElement("div"); card.id = "piq-card"; card.innerHTML = `<div class="in"></div>`;
    document.documentElement.append(card, cap, rip, cur);
    window.addEventListener("mousemove", (e) => { cur.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 2}px)`; }, true);
    window.addEventListener("mousedown", (e) => {
      rip.style.left = e.clientX + "px"; rip.style.top = e.clientY + "px";
      rip.classList.remove("go"); void rip.offsetWidth; rip.classList.add("go");
    }, true);
    window.__piq = {
      cap(eyebrow, html, pos) {
        // "left": centred under the chart when the plugin or a source drawer fills the right side
        cap.style.left = pos === "left" ? "544px" : "50%";
        cap.style.maxWidth = pos === "left" ? "548px" : "1040px";
        cap.style.top = pos === "top" ? "74px" : "auto";
        cap.style.bottom = pos === "top" ? "auto" : "30px";
        cap.querySelector(".e").textContent = eyebrow || "";
        cap.querySelector(".e").style.display = eyebrow ? "block" : "none";
        cap.querySelector(".t").innerHTML = html;
        cap.classList.add("on");
      },
      uncap() { cap.classList.remove("on"); },
      card(html) { card.querySelector(".in").innerHTML = html; void card.offsetWidth; card.classList.add("on"); },
      uncard() { card.classList.remove("on"); },
      cursor(show) { cur.style.display = show ? "block" : "none"; },
    };
  };
  if (document.head && document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
};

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
      fs.writeFileSync(path.join(framesDir, "frames.txt"), lines.join("\n") + "\n");
      await ctx.close();
      return frames.length ? frames.at(-1).t - frames[0].t : 0;
    },
    cap: (eyebrow, html, pos) => page.evaluate(([e, h, p]) => window.__piq.cap(e, h, p), [eyebrow, html, pos]),
    uncap: () => page.evaluate(() => window.__piq.uncap()),
    async card(html, ms) { await page.evaluate((h) => window.__piq.card(h), html); await sleep(ms); },
    async uncard() { await page.evaluate(() => window.__piq.uncard()); await sleep(650); },
    cursor: (show) => page.evaluate((s) => window.__piq.cursor(s), show),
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
      const b = await locator.boundingBox();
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
