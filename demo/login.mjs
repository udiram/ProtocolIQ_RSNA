// Opens a real Chrome window on the live site and waits for the user to sign in themselves.
// The session stays in this throw-away profile; the recorder reuses it. No password is read or stored by this script.
import { chromium } from "playwright-core";
const SITE = "https://protocoliq-production-fc66474e.up.railway.app/";
const ctx = await chromium.launchPersistentContext(new URL("./profile", import.meta.url).pathname, {
  channel: "chrome", headless: false, viewport: { width: 1100, height: 760 },
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto(SITE);
const deadline = Date.now() + 10 * 60_000;
let authed = false;
while (Date.now() < deadline) {
  try { authed = await page.evaluate(() => fetch("/api/session").then((r) => r.json()).then((s) => s.authed)); } catch { /* window navigating */ }
  if (authed) break;
  await page.waitForTimeout(1500);
}
console.log(authed ? "SIGNED_IN" : "TIMED_OUT");
await page.waitForTimeout(800);
await ctx.close();
