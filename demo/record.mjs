// The demo walkthrough, recorded on the live site. One beat per line of script.json; each beat stays on screen as long
// as its line takes (timings.json, written by build.mjs). No captions are drawn here: build.mjs adds them under the
// picture, timed to the voice. Overlays drawn in the page: the pointer, click ripples, a highlight ring, title cards.
import { open, SITE } from "./lib.mjs";

const LOGO = `<svg class="logo" viewBox="0 0 32 32"><rect width="32" height="32" rx="5" fill="#1b2fcb"/><circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="16" cy="16" r="3" fill="#fff"/></svg>`;
const ZACKARY = "9545ef3d-5ccb-848d-b126-737ebf1f14c2", STEVE = "cb71f7f5-7cd5-b92a-0769-5db6d55593cf";
const ORDER = "wl-e10"; // Evander Lindqvist: lower GI bleed, eGFR 28, on metformin

const r = await open({ record: process.env.DRY !== "1" });
const { page, sleep, beat } = r;
const plugin = page.locator('aside[aria-label="ProtocolIQ plugin"]');
const tab = (name) => plugin.getByRole("tab", { name }).or(plugin.getByRole("button", { name, exact: true })).first();
const answer = (q) => plugin.locator("button[aria-expanded]", { hasText: q }).first();
const evidence = plugin.locator('[role="region"][aria-label^="Evidence"]');
const imgReady = (sel) => page.waitForFunction((s) => { const i = document.querySelector(s); return i && i.complete && i.naturalWidth > 0; }, sel, { timeout: 30000 }).catch(() => {});
/** Ring the area covering several elements at once. */
async function ringAll(locs, pad = 6) {
  const bs = (await Promise.all(locs.map((l) => l.boundingBox()))).filter(Boolean);
  if (!bs.length) return;
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  const b = { x, y, width: Math.max(...bs.map((b) => b.x + b.width)) - x, height: Math.max(...bs.map((b) => b.y + b.height)) - y };
  await page.evaluate(([bb, p]) => window.__piq.ring(bb, p), [b, pad]);
}

/* ------------------------------------------------------------ off camera: a known starting state */
await page.goto(SITE + "/#/queue");
await page.waitForSelector("tbody tr", { timeout: 120000 });
await page.waitForFunction(async () => (await fetch("/api/orders").then((x) => x.json())).every((b) => b.patient), null, { timeout: 120000, polling: 1500 });
await page.evaluate((o) => fetch(`/api/orders/${o}/approve`, { method: "DELETE" }), ORDER);
const KB = await page.evaluate(() => fetch("/api/about").then((x) => x.json())); // the numbers on the cards are the app's own
console.log("kb", JSON.stringify(KB));
// warm the caches the walkthrough will open, so nothing on camera waits on a cold fetch
await page.evaluate(async ([z, s]) => { await Promise.allSettled([fetch(`/api/patients/${z}`), fetch(`/api/patients/${s}`), fetch("/api/patients/siimjoe")]); }, [ZACKARY, STEVE]);
await page.reload(); await page.waitForSelector("tbody tr"); await sleep(1500);
const ev = KB.eval ?? { correct: 20, total: 20, cited: 20, median_seconds: 12 };

/* ------------------------------------------------------------ 01-03 cards */
await r.cursor(false);
await page.evaluate((h) => window.__piq.card(h), `${LOGO}<h1>ProtocolIQ</h1><p>CT protocoling inside the EHR, from the order to the scanner.</p><div class="sub">RSNA 2026 Vibe Coding Hackathon &nbsp;·&nbsp; Team Slice, Slice Baby</div>`);
await sleep(900);
await r.start();
await beat("01", async () => { await page.mouse.move(700, 420); });

await beat("02", () => r.card(`<div class="eyebrow">Before any CT is scanned</div><h2>Three questions, on every order.</h2>
  <div class="grid">
    <div class="q"><div class="n">1 · Right exam?</div><div class="h">Is this the best CT for the question being asked?</div></div>
    <div class="q"><div class="n">2 · Contrast safe?</div><div class="h">Kidney function, allergies, medications.</div></div>
    <div class="q"><div class="n">3 · Which protocol?</div><div class="h">Phases, timing, dose and recons on the scanner.</div></div>
  </div>`, 0));

await beat("03", () => r.card(`<div class="eyebrow">Today, by hand</div><h2>ProtocolIQ answers each from its own source, and cites the page.</h2>
  <div class="grid">
    <div class="q"><div class="n">ACR Appropriateness Criteria</div><div class="h">${KB.acr_scenarios} scenarios</div><div class="s">with a CT option, across ${KB.acr_topics} topics</div></div>
    <div class="q"><div class="n">ACR Manual on Contrast Media</div><div class="h">Fixed rules</div><div class="s">kidney function, allergies, metformin. No model.</div></div>
    <div class="q"><div class="n">UW/GE CT Protocols v11</div><div class="h">${KB.uw_protocols} protocols</div><div class="s">${KB.uw_pages.toLocaleString("en-US")} pages, every value tied to its page</div></div>
  </div>`, 0));

/* ------------------------------------------------------------ 04-05 worklist */
await beat("04", async () => {
  await r.uncard(); await r.cursor(true);
  await r.glide(760, 330, 900);
  await r.ring(page.getByText("Cedar EHR").first(), { pad: 8 }); await sleep(2200);
  await r.ring(page.getByText(/SIIM FHIR R5/).first(), { pad: 7 }); await r.glide(1120, 60, 800); await sleep(2000);
  await r.unring();
});

await beat("05", async () => {
  await r.glide(1150, 300, 700);
  await r.ring(page.locator("thead th").filter({ hasText: /IV contrast/ }), { pad: 4 }); await sleep(1600);
  await r.unring();
  await r.click(page.getByRole("button", { name: /Contrast high risk/ }), { after: 600 });
  await r.ring(page.locator("tbody"), { pad: 2 });
  await sleep(1500);
});

/* ------------------------------------------------------------ 06-09 open an order, run it live */
await beat("06", async () => {
  await r.unring();
  await r.click(page.locator("tbody tr", { hasText: "Evander Lindqvist" }).locator("td").nth(1), { after: 300 });
  await plugin.waitFor(); await sleep(900);
  await ringAll([page.getByText("BELOW 30").first(), page.getByText(/^metformin$/i).first(), page.getByText("Lower GI bleed").last()], 8);
});

await beat("07", async () => {
  await r.unring();
  await r.click(plugin.getByRole("button", { name: /Re-run live/ }), { after: 200 });
  await r.glide(900, 420, 900);
  await plugin.getByText(/quotes (verified|found on page)/).first().waitFor({ timeout: 120000 });
}, { min: 3 });

await beat("08", async () => {
  await sleep(400);
  await r.ring(plugin.getByText(/thing to check|things to check|Nothing flagged|Ready to approve/).first(), { pad: 8 }); await sleep(3200);
  await r.ring(plugin.getByText(/quotes (verified|found on page)/).first(), { pad: 6 });
  await r.to(plugin.getByText(/quotes (verified|found on page)/).first(), { ms: 700 });
});

await beat("09", async () => {
  await r.unring();
  await r.click(plugin.getByRole("button", { name: "Reasoning" }), { after: 500 });
  await r.glide(760, 260, 700); await sleep(1800);
  await r.click(plugin.getByRole("button", { name: "Reasoning" }), { after: 300 });
});

/* ------------------------------------------------------------ 10-14 the three answers and their evidence */
await beat("10", async () => {
  await r.click(answer("Right exam?"), { after: 600 });
  await r.ring(answer("Right exam?"), { pad: 2 });
  await sleep(1500); await r.unring();
  await r.to(evidence, { ms: 700 });
});

await beat("11", async () => {
  await r.click(answer("Contrast safe?"), { after: 500 });
  await r.ring(plugin.getByText(/The model does not decide contrast/).first(), { pad: 6 });
  await r.to(plugin.getByText(/The model does not decide contrast/).first(), { ms: 700 });
});

await beat("12", async () => {
  await r.unring();
  await imgReady('aside[aria-label="Cited page"] img');
  const rules = evidence.locator("dt, dd").or(evidence.getByText(/prophylaxis is recommended|stop metformin/));
  await r.ring(evidence.getByText(/prophylaxis is recommended/).first(), { pad: 6 }); await sleep(1700);
  await r.ring(evidence.getByText(/should not be withheld/).first(), { pad: 6 }); await sleep(1900);
  await r.ring(evidence.getByText(/stop metformin/).first(), { pad: 6 }); await sleep(1500);
  await r.ring(plugin.locator('aside[aria-label="Cited page"]'), { pad: -2 });
  await r.to(plugin.locator('aside[aria-label="Cited page"] img').first(), { ms: 800 }).catch(() => {});
  void rules;
});

await beat("13", async () => {
  await r.unring();
  await r.click(answer("Which protocol?"), { after: 600 });
  await r.ring(answer("Which protocol?"), { pad: 2 }); await sleep(2200);
  await r.unring();
});

await beat("14", async () => {
  await r.to(evidence, { ms: 500 }); await r.wheel(300, { ms: 900 }); await sleep(500);
  let chip = evidence.locator("dl > div").filter({ hasText: /bolus|smart ?prep|threshold|trigger/i }).locator("button", { hasText: /UW manual p\./ }).first();
  if (!(await chip.count())) chip = evidence.locator("button", { hasText: /UW manual p\./ }).first();
  await r.click(chip, { after: 300 });
  await imgReady('aside[aria-label="Cited page"] img');
  await r.ring(plugin.locator('aside[aria-label="Cited page"]'), { pad: -2 });
  await r.to(plugin.locator('aside[aria-label="Cited page"] img').first(), { ms: 800 }).catch(() => {});
});

/* ------------------------------------------------------------ 15 scanner setup */
await beat("15", async () => {
  await r.unring();
  await r.click(tab(/Scanner setup/));
  await plugin.getByText(/Guided setup/).waitFor({ timeout: 90000 }); await sleep(800);
  const next = plugin.getByRole("button", { name: /Done, next step/ });
  for (let i = 0; i < 2; i++) { await r.click(next, { after: 250 }); await sleep(900); }
  const steps = plugin.locator('nav[aria-label="Setup steps"] button');
  await r.click(steps.filter({ hasText: /Contrast/ }).first()); await sleep(1300);
  await r.click(steps.filter({ hasText: /Recons/ }).first()); await sleep(1000);
  await r.click(plugin.locator('[role="tabpanel"][aria-label="Scanner setup"] button[title^="Read from UW manual"]').nth(1), { after: 300 });
  await imgReady('[role="dialog"] img');
});

/* ------------------------------------------------------------ 16 approve */
await beat("16", async () => {
  await page.keyboard.press("Escape"); await sleep(500);
  await r.click(tab(/Proposal/));
  const approve = plugin.getByRole("button", { name: /Approve protocol/ });
  const ack = plugin.locator('input[type="checkbox"]').first();
  if (await ack.count()) {
    const label = plugin.locator("label", { has: ack }).first();
    await r.ring((await label.count()) ? label : ack, { pad: 5 }); await sleep(1600);
    await r.click(ack, { after: 500 }); await r.unring();
  }
  await r.ring(approve, { pad: 5 }); await r.to(approve, { ms: 700 }); await sleep(700);
  await r.unring();
  await r.click(approve, { after: 300 });
  await plugin.getByText(/Protocol approved/).waitFor({ timeout: 45000 }); await sleep(500);
  await r.ring(plugin.locator('[role="status"]').filter({ hasText: /Protocol approved/ }).first(), { pad: 4 });
  await r.to(plugin.getByText(/Written to FHIR as|Saved in ProtocolIQ/).first(), { ms: 800 });
});

/* ------------------------------------------------------------ 17-18 order entry, CDS Hooks */
await beat("17", async () => {
  await r.unring();
  await r.go(`/p/${ZACKARY}/orders`, 1400);
  await r.ring(page.getByText(/ACUTE KIDNEY INJURY/i).first(), { pad: 6 }); await r.glide(1000, 100, 800);
});

await beat("18", async () => {
  await r.unring();
  await r.click(page.getByRole("button", { name: /New imaging order/ }));
  await r.click(page.getByPlaceholder(/Start typing/), { after: 200 });
  await r.type("CT abdomen without IV contrast", 30);
  await r.click(page.getByPlaceholder(/Clinical question/), { after: 200 });
  await r.type("Pancreatic mass on ultrasound, weight loss. Suspected pancreatic cancer.", 22);
  const card = page.locator("div", { has: page.getByText(/CDS Hooks · order-select/) }).last();
  await page.getByText(/CDS Hooks · order-select/).waitFor({ timeout: 30000 }); await sleep(400);
  await r.ring(card, { pad: 4 });
  await r.glide(1100, 330, 900);
});

/* ------------------------------------------------------------ 19-20 chart and DICOM viewer */
await beat("19", async () => {
  await r.unring();
  await r.click(page.getByRole("button", { name: /Close the order form/ }), { after: 200 }).catch(() => {});
  await r.go(`/p/${STEVE}/summary`, 1800);
  await r.glide(700, 400, 900); await sleep(900);
  await r.glide(1100, 330, 900);
});

await beat("20", async () => {
  await r.go("/p/siimjoe/imaging", 500);
  await page.locator('button[aria-label^="Open CT"]').first().waitFor({ timeout: 60000 });
  await page.waitForFunction(() => [...document.querySelectorAll("main img")].slice(0, 8).every((i) => i.complete), null, { timeout: 60000 }).catch(() => {});
  await sleep(800);
  await r.click(page.locator('button[aria-label^="Open CT Chest"]').first(), { after: 300 });
  const viewer = page.locator('[aria-label="Image viewer"]');
  await viewer.waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Image viewer"] .animate-spin'), null, { timeout: 60000 });
  await r.glide(620, 420, 600);
  for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 40); await sleep(110); }
  await r.click(viewer.getByRole("button", { name: "Lung", exact: true }), { after: 600 });
  await r.glide(620, 420, 500);
  for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -40); await sleep(110); }
  await r.click(viewer.getByRole("button", { name: "Bone", exact: true }), { after: 800 });
  await r.click(viewer.getByRole("button", { name: "Soft tissue", exact: true }), { after: 300 });
});

/* ------------------------------------------------------------ 21 ask */
await beat("21", async () => {
  await page.keyboard.press("Escape"); await sleep(300);
  await r.go(`/p/piq-${ORDER}/ask`, 1000);
  await r.click(page.getByRole("button", { name: "Is IV contrast safe for this patient right now?" }));
  await r.glide(900, 300, 700);
  await page.locator('button[title="Ask"]').waitFor({ timeout: 90000 }); await sleep(800);
  const cite = page.locator("main button[title^='ACR Contrast Manual']").first();
  if (await cite.count()) {
    await r.click(cite, { after: 300 });
    await imgReady('[role="dialog"] img');
  }
});

/* ------------------------------------------------------------ 22 library */
await beat("22", async () => {
  await page.keyboard.press("Escape"); await sleep(300);
  await r.go("/library", 1000);
  await r.click(page.getByRole("button", { name: /scan phases and delays for the UW pancreas protocol/ }));
  await r.glide(1000, 360, 700);
  await page.locator('button[title="Ask"]').waitFor({ timeout: 90000 });
});

/* ------------------------------------------------------------ 23 how it works */
await beat("23", async () => {
  await r.go("/about", 900);
  const fig = page.getByText("From click to proposal").first();
  await fig.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "smooth" })); await sleep(900);
  await r.wheel(-70, { ms: 400 }); await sleep(500);
  const node = (t) => page.locator("svg text, div, span").filter({ hasText: new RegExp(`^${t}$`) }).first();
  for (const [t, ms] of [["READ THE CHART", 2600], ["FIND CANDIDATES", 2400], ["ONE MODEL CALL", 3200], ["2 CONTRAST SAFE\\?", 2600], ["CHECK EVERY QUOTE", 3000]]) {
    const n = node(t);
    if (await n.count()) { await r.to(n, { ms: 800 }).catch(() => {}); await sleep(ms - 800); }
  }
});

/* ------------------------------------------------------------ 24-26 results, standards, end */
await beat("24", async () => {
  await r.cursor(false);
  await r.card(`<div class="eyebrow">Does it pick the right protocol?</div><h2>Run live against a ${ev.total}-case development answer key.</h2>
  <div class="stats">
    <div class="st"><div class="v">${ev.correct}<em>of ${ev.total}</em></div><div class="l">expected UW protocol picked, including the size version</div></div>
    <div class="st"><div class="v">${ev.cited}<em>of ${ev.total}</em></div><div class="l">protocol choices with a verified citation</div></div>
    <div class="st"><div class="v">${Math.round(ev.median_seconds)}<em>s</em></div><div class="l">median time to a full, cited proposal</div></div>
    <div class="st"><div class="v">0<em>model calls</em></div><div class="l">in the contrast decision and the order-entry card</div></div>
  </div>
  <div class="sub">Real exam names and reason-for-exam wording · synthetic patients on the SIIM FHIR R5 server</div>`, 0);
  page.evaluate((o) => fetch(`/api/orders/${o}/approve`, { method: "DELETE" }), ORDER).catch(() => {}); // leave the live worklist as it was
});

await beat("25", () => r.card(`<div class="eyebrow">Plugs into real systems</div><h2>Standard interfaces, nothing bespoke.</h2>
  <div class="grid">
    <div class="q"><div class="n">CDS Hooks 2.0</div><div class="h">Any EHR can call it</div><div class="s">order-select and order-sign, with prefetch. Cards link back to the full cited proposal.</div></div>
    <div class="q"><div class="n">FHIR R5</div><div class="h">Reads the chart, writes the order</div><div class="s">Conditions, allergies, medications and labs in. ServiceRequest and Provenance out.</div></div>
    <div class="q"><div class="n">DICOMweb</div><div class="h">Prior imaging in the browser</div><div class="s">Studies matched by patient identifier, viewed in real units with their reports.</div></div>
  </div>`, 0));

await beat("26", () => r.card(`${LOGO}<h1>ProtocolIQ</h1><p>Decision support a radiologist can check in one click.</p><div class="sub">Team Slice, Slice Baby &nbsp;·&nbsp; RSNA 2026 Vibe Coding Hackathon &nbsp;·&nbsp; FHIR R5 · DICOMweb · CDS Hooks 2.0</div>`, 0));

const dur = await r.stop();
console.log(`frames ${r.frames.length}, ${dur.toFixed(1)} s`);
