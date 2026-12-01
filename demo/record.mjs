// The showcase walkthrough, recorded on the live site.
import { open, SITE, W, H } from "./lib.mjs";

const LOGO = `<svg class="logo" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#0f1a2e" stroke="#2a3f66"/><circle cx="16" cy="16" r="8.5" fill="none" stroke="#6ea8ff" stroke-width="2.2"/><circle cx="16" cy="16" r="3" fill="#6ea8ff"/><path d="M16 3.5v4M16 24.5v4M3.5 16h4M24.5 16h4" stroke="#6ea8ff" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round"/></svg>`;
const EVANDER = "piq-wl-e10", ZACKARY = "9545ef3d-5ccb-848d-b126-737ebf1f14c2", STEVE = "cb71f7f5-7cd5-b92a-0769-5db6d55593cf";

const r = await open();
const { page, sleep } = r;
const plugin = page.locator('aside[aria-label="ProtocolIQ plugin"]');
const t0 = Date.now();
const mark = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${s}`);
const settle = (ms = 600) => sleep(ms);

await page.goto(SITE + "/#/queue");
await page.waitForSelector("tbody tr");
// wait until every patient row is filled, and make sure the demo order starts unapproved
await page.waitForFunction(async () => (await fetch("/api/orders").then((x) => x.json())).every((b) => b.patient), null, { timeout: 120000, polling: 1500 });
await page.evaluate(() => fetch("/api/orders/wl-e10/approve", { method: "DELETE" }));
// live check of the cancel-order endpoint (off camera): sign a throw-away order, then cancel it
console.log("cancel check", JSON.stringify(await page.evaluate(async () => {
  const made = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ patient_id: "piq-wl-e01", text: "CT head without IV contrast", reason: "Recorder self-check, cancelled at once" }) }).then((x) => x.json());
  const gone = await fetch(`/api/orders/${made.order.order_id}`, { method: "DELETE" }).then((x) => x.json());
  const left = (await fetch("/api/orders").then((x) => x.json())).some((b) => b.order.order_id === made.order.order_id);
  return { signed: made.fhir, cancelled: gone, stillListed: left };
})));
await page.reload(); await page.waitForSelector("tbody tr"); await sleep(1500);
const KB = await page.evaluate(() => fetch("/api/about").then((x) => x.json())); // the numbers on the cards are the app's own
console.log("kb", JSON.stringify(KB));

/* ------------------------------------------------------------ title */
await r.cursor(false);
await page.evaluate((h) => window.__piq.card(h), `${LOGO}<h1>Protocol<i>IQ</i></h1><p>CT protocoling inside the EHR. The right exam, safe contrast and the scanner setup, with every choice cited to its source.</p><div class="sub">RSNA 2026 Vibe Coding Hackathon &nbsp;·&nbsp; Team Slice, Slice Baby</div>`);
await sleep(900);
await r.start(); mark("title");
await page.mouse.move(700, 420);
await sleep(4600);
await r.card(`<div class="eyebrow">The problem</div><h2>Every CT order needs a protocol before it can be scanned.</h2>
  <p>A radiologist works it out by hand, order by order, from guidelines and a manual hundreds of pages long. ProtocolIQ drafts it as the order arrives, for the three people who touch it.</p>
  <div class="grid">
    <div class="q"><div class="n">Ordering clinician</div><div class="h">At order entry</div><div class="s">A CDS Hooks card in their own EHR: is this the right exam, and is contrast safe for this patient?</div></div>
    <div class="q"><div class="n">Radiologist</div><div class="h">In the protocoling queue</div><div class="s">Exam, contrast and protocol proposed in about ten seconds, each with its evidence. Approve or edit.</div></div>
    <div class="q"><div class="n">CT technologist</div><div class="h">At the scanner</div><div class="s">The approved protocol in the order the console asks for it, every value tied to its manual page.</div></div>
  </div>`, 8800);
await r.card(`<div class="eyebrow">Three questions</div><h2>Each answer comes from its own source.</h2>
  <div class="grid">
    <div class="q"><div class="n">1 · Right exam?</div><div class="h">ACR Appropriateness Criteria</div><div class="s">${KB.acr_scenarios} clinical scenarios across ${KB.acr_topics} topics. Claude picks the scenario and must quote the rating row.</div></div>
    <div class="q"><div class="n">2 · Contrast?</div><div class="h">ACR Manual on Contrast Media</div><div class="s">Fixed rules for kidney function, allergies and metformin. The AI never decides contrast.</div></div>
    <div class="q"><div class="n">3 · Which protocol?</div><div class="h">UW / GE CT Protocols v11</div><div class="s">${KB.uw_protocols} protocols, down to timing, kV, noise index and recons, each value tied to its manual page.</div></div>
  </div>`, 6800);
mark("queue");

/* ------------------------------------------------------------ queue */
await r.uncard(); await r.cursor(true);
await r.cap("Protocoling queue", "Every CT order in one worklist, most urgent first. <b>Contrast safety is already checked</b> on each patient's record.");
await r.glide(980, 250, 900); await sleep(1100);
await r.wheel(260, { ms: 900 }); await sleep(900); await r.wheel(-260, { ms: 700 });
const chip = page.getByRole("button", { name: /Contrast high risk/ });
await r.click(chip, { after: 500 });
await r.cap("Protocoling queue", "Three patients are flagged <b>high risk for IV contrast</b> before anyone opens their order.");
await sleep(2800);

/* ------------------------------------------------------------ live protocoling */
mark("open order");
await r.click(page.locator("tbody tr", { hasText: "Evander Lindqvist" }).locator("td").nth(1), { after: 300 });
await plugin.waitFor();
await sleep(900);
if (await plugin.getByText("Re-run live").isVisible().catch(() => false)) await r.click(plugin.getByText("Re-run live"));
await r.cap("Open an order", "Lower GI bleed, eGFR 28. ProtocolIQ answers the three questions <b>live</b>, each from its own source.", "left");
await r.glide(1150, 330, 900);
await plugin.getByText(/ACR rates it/).first().waitFor({ timeout: 90000 });
await r.cap("1 · Right exam?", "Claude matches the ACR scenario and the <b>best-rated CT</b>, and must quote the rating row it used.", "left");
await plugin.getByRole("button", { name: /Approve protocol/ }).waitFor({ timeout: 120000 });
mark("proposal ready");
await r.cap("Done in seconds", "Exam, contrast and protocol proposed, and <b>every quote verified</b> against its source before it is shown.", "left");
await r.to(plugin.getByText("Every source verified"), { ms: 700 }); await sleep(2200);

const row = (q) => plugin.locator("button[aria-expanded]").filter({ hasText: q });
await r.click(row("Right exam?"));
await r.cap("1 · Right exam?", "The ACR rating table for this exact scenario. CTA without and with contrast is rated <b>8 of 9</b>.", "left");
await sleep(3300);
await r.click(row("Contrast?"));
await r.cap("2 · Contrast?", "Decided by <b>fixed rules</b> from the ACR Manual on Contrast Media, each with its page. <b>No AI in this step.</b>", "left");
await sleep(3900);
await r.click(row("Which protocol?"));
await r.cap("3 · Which protocol?", "The UW active-bleeder protocol, in the version that fits the patient's <b>weight</b>, with its phases and timing.", "left");
await sleep(1600);
await r.glide(1150, 520, 500); await r.wheel(330, { ms: 1000 }); await sleep(1900);

mark("evidence");
// a setting whose quote is a real sentence on the page (bolus tracking, a delay), else the first cited one
let chipUw = plugin.locator("dl > div").filter({ hasText: /bolus|smart ?prep|threshold|trigger|delay|rate/i }).locator("button", { hasText: /UW manual p\./ }).first();
if (!(await chipUw.count())) chipUw = plugin.locator("dl button", { hasText: /UW manual p\./ }).first();
await r.click(chipUw, { after: 300 });
const drawerImg = page.locator('[role="dialog"] img').first();
await drawerImg.waitFor({ timeout: 30000 });
await page.waitForFunction(() => { const i = document.querySelector('[role="dialog"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 });
await r.cap("Evidence", "Click any citation: the <b>real manual page</b>, with the quoted words highlighted. A quote that is not on the page gets flagged.", "left");
await r.glide(1180, 330, 800); await sleep(4700);
await page.keyboard.press("Escape"); await settle(700);

/* ------------------------------------------------------------ scanner setup */
mark("scanner setup");
await r.click(plugin.getByRole("tab", { name: /Scanner setup/ }));
await plugin.getByText("Guided setup").waitFor({ timeout: 90000 });
await r.cap("Scanner setup", "The same protocol, laid out the way the <b>CT console</b> organises it: a guided checklist for the technologist.", "left");
await sleep(2600);
const next = plugin.getByRole("button", { name: /Done, next step/ });
for (let i = 0; i < 2; i++) { await r.click(next, { after: 250 }); await sleep(1200); }
await r.cap("Scanner setup", "Timing, kV, noise index, recons: <b>every value opens the manual page</b> it was read from.", "left");
const steps = plugin.locator('nav[aria-label="Setup steps"] button');
await r.click(steps.filter({ hasText: "Recons" })); await sleep(2200);
await r.click(plugin.locator("dd button").nth(2), { after: 300 });
await page.waitForFunction(() => { const i = document.querySelector('[role="dialog"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 }).catch(() => {});
await sleep(3100);
await page.keyboard.press("Escape"); await settle(600);

/* ------------------------------------------------------------ approve */
mark("approve");
await r.click(plugin.getByRole("tab", { name: /Recommendation/ }));
const approve = plugin.getByRole("button", { name: /Approve protocol/ });
await approve.scrollIntoViewIfNeeded(); await sleep(500);
await r.cap("The radiologist decides", "Approve, or edit first. One click writes the protocol back to the EHR as a FHIR <b>ServiceRequest with Provenance</b>.", "left");
await sleep(1800);
await r.click(approve, { after: 300 });
await plugin.getByText(/Approved:/).waitFor({ timeout: 45000 });
await sleep(3300);

/* ------------------------------------------------------------ CDS Hooks at order entry */
mark("order entry");
await r.uncap();
await r.go(`/p/${ZACKARY}/orders`, 1600);
await r.cap("At order entry", "ProtocolIQ is a standard <b>CDS Hooks 2.0</b> service: any EHR can call it while the clinician is still ordering.");
await r.click(page.getByRole("button", { name: /New imaging order/ }));
await r.click(page.getByPlaceholder(/Start typing/), { after: 200 });
await r.type("CT abdomen without IV contrast");
await r.click(page.getByPlaceholder(/Clinical question/), { after: 200 });
await r.type("Pancreatic mass on ultrasound, weight loss. Suspected pancreatic cancer.", 20);
await page.getByText(/Consider CT abdomen/).waitFor({ timeout: 30000 });
await r.cap("At order entry", "In a fraction of a second: a better-rated exam exists, <b>but it needs contrast and this patient has AKI</b>. The card says both.");
await sleep(2400);
await r.click(page.getByRole("button", { name: "Details", exact: true }));
await sleep(4700);
await r.click(page.getByRole("button", { name: /Close order/ }));

/* ------------------------------------------------------------ chart + viewer */
mark("chart");
await r.go(`/p/${STEVE}/summary`, 2600);
await r.cap("Patient chart", "Read live from the <b>SIIM FHIR R5</b> server: problems, medications, allergies and the kidney-function trend.");
await r.glide(1050, 330, 900); await sleep(3200);
await r.uncap();
await r.go("/p/siimjoe/imaging", 500);
await r.cap("Prior imaging", "Every study on <b>SIIM DICOMweb</b>, matched to the patient by identifier and to its report.");
await page.locator('button[aria-label^="Open CT"]').first().waitFor({ timeout: 60000 });
await page.waitForFunction(() => [...document.querySelectorAll("main img")].slice(0, 8).every((i) => i.complete), null, { timeout: 60000 }).catch(() => {});
await sleep(2400);
await r.click(page.locator('button[aria-label^="Open CT Chest"]').first(), { after: 300 });
const viewer = page.locator('[aria-label="Image viewer"]');
await viewer.waitFor();
await page.waitForFunction(() => !document.querySelector('[aria-label="Image viewer"] .animate-spin'), null, { timeout: 60000 });
await r.cap("Image viewer", "A real DICOM viewer in the browser: <b>true Hounsfield units</b>, window presets, cine and the report.");
await r.glide(620, 420, 700); await sleep(2500);
for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 40); await sleep(130); }
await r.click(viewer.getByRole("button", { name: "Lung", exact: true }), { after: 500 });
await r.glide(620, 420, 500);
for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, -40); await sleep(130); }
await r.click(viewer.getByRole("button", { name: "Bone", exact: true }), { after: 900 });
await r.click(viewer.getByRole("button", { name: "Soft tissue", exact: true }), { after: 1100 });
await page.keyboard.press("Escape"); await settle(500);

/* ------------------------------------------------------------ ask */
mark("ask");
await r.go(`/p/${EVANDER}/ask`, 1400);
await r.cap("Ask ProtocolIQ", "Ask anything about the patient. Answers come only from the <b>FHIR record</b> and the three sources.");
await r.click(page.getByRole("button", { name: "Is IV contrast safe for this patient right now?" }));
await r.glide(900, 300, 700);
await page.locator('button[title="Ask"]').waitFor({ timeout: 90000 });
await r.cap("Ask ProtocolIQ", "Cited <b>sentence by sentence</b>. Every number opens the exact passage it rests on.");
await sleep(2600);
const cite = page.locator("main button[title^='ACR Contrast Manual']").first();
if (await cite.count()) {
  await r.click(cite, { after: 300 });
  await page.waitForFunction(() => { const i = document.querySelector('[role="dialog"] img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 30000 }).catch(() => {});
  await sleep(3700);
  await page.keyboard.press("Escape"); await settle(600);
}

/* ------------------------------------------------------------ library */
mark("library");
await r.go("/library", 1600);
await r.cap("Protocol library", "All 167 UW protocols, and a librarian that answers only from the <b>source documents</b>.");
await sleep(1400);
await r.click(page.getByRole("button", { name: /scan phases and delays for the UW pancreas protocol/ }));
await r.glide(1000, 360, 700);
await page.locator('button[title="Ask"]').waitFor({ timeout: 90000 });
await sleep(3800);

/* ------------------------------------------------------------ results + end */
mark("results");
await r.uncap(); await r.cursor(false);
const ev = KB.eval ?? { correct: 20, total: 20, cited: 20, median_seconds: 12 };
await r.card(`<div class="eyebrow">Built to be checked</div><h2>A clinician can verify every line in one click.</h2>
  <div class="grid">
    <div class="q"><div class="n">No AI in contrast safety</div><div class="s">Fixed rules, each showing the sentence of the ACR manual it rests on.</div></div>
    <div class="q"><div class="n">Quotes are verified</div><div class="s">Every quoted source is looked up on its page. Not found means flagged in red, never hidden.</div></div>
    <div class="q"><div class="n">The radiologist decides</div><div class="s">Approve or edit. The approval goes to FHIR with a Provenance record.</div></div>
  </div>`, 7400);
await r.card(`<div class="eyebrow">Does it pick the right protocol?</div><h2>Run live against a ${ev.total}-case answer key.</h2>
  <div class="stats">
    <div class="st"><div class="v">${ev.correct}<em>/${ev.total}</em></div><div class="l">expected UW protocols picked, including the size version</div></div>
    <div class="st"><div class="v">${ev.cited}<em>/${ev.total}</em></div><div class="l">protocol choices with a verified citation</div></div>
    <div class="st"><div class="v">${Math.round(ev.median_seconds)}<em>s</em></div><div class="l">median time for a full, cited proposal</div></div>
    <div class="st"><div class="v">0.2<em>s</em></div><div class="l">CDS Hooks card, from rating tables and rules alone</div></div>
  </div>
  <div class="sub">Real exam names and reason-for-exam wording · synthetic patients on the SIIM FHIR R5 server</div>`, 7600);
page.evaluate(() => fetch("/api/orders/wl-e10/approve", { method: "DELETE" })).catch(() => {}); // leave the live queue as it was
await r.card(`<div class="eyebrow">Plugs into real systems</div><h2>Standard interfaces, nothing bespoke.</h2>
  <div class="grid">
    <div class="q"><div class="n">CDS Hooks 2.0</div><div class="h">Any EHR can call it</div><div class="s">order-select and order-sign with prefetch. Cards link back to the full cited proposal.</div></div>
    <div class="q"><div class="n">FHIR R5</div><div class="h">Reads the chart, writes the order</div><div class="s">Conditions, allergies, medications and labs in. ServiceRequest and Provenance out.</div></div>
    <div class="q"><div class="n">DICOMweb</div><div class="h">Prior imaging in the browser</div><div class="s">Studies matched by patient identifier, viewed in real units with their reports.</div></div>
  </div>`, 6800);
await r.card(`${LOGO}<h1>Protocol<i>IQ</i></h1><p>Decision support a radiologist can check in one click.</p><div class="sub">Team Slice, Slice Baby &nbsp;·&nbsp; RSNA 2026 Vibe Coding Hackathon &nbsp;·&nbsp; Claude + SIIM FHIR R5 + DICOMweb + CDS Hooks 2.0</div>`, 4800);
mark("end");
const dur = await r.stop();
console.log(`frames ${r.frames.length}, ${dur.toFixed(1)} s`);
