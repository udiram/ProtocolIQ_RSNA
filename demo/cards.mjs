// End cards, shared by record.mjs and patch-cards.mjs (which re-renders them without the live site).
export const LOGO = `<svg class="logo" viewBox="0 0 32 32"><rect width="32" height="32" rx="5" fill="#1b2fcb"/><circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" stroke-width="2.6"/><circle cx="16" cy="16" r="3" fill="#fff"/></svg>`;
export const card24 = (ev) => `<div class="eyebrow">Development check</div><h2>${ev.total} synthetic cases used while building the prototype.</h2>
  <div class="stats" style="grid-template-columns:repeat(3,1fr)">
    <div class="st"><div class="v">${ev.correct}<em>of ${ev.total}</em></div><div class="l">expected UW protocol and size version selected</div></div>
    <div class="st"><div class="v">${ev.cited}<em>of ${ev.total}</em></div><div class="l">protocol choices with the quoted passage found on its cited page</div></div>
    <div class="st"><div class="v">0<em>model calls</em></div><div class="l">in the contrast decision and the order-entry card</div></div>
  </div>
  <div class="sub">Not held-out clinical validation. Next: independent clinical evaluation and measuring the workflow benefit.</div>`;
export const card25 = (SITE) => `<div class="eyebrow">Integration</div><h2>Built on standard interfaces.</h2>
  <div class="grid">
    <div class="q"><div class="n">CDS Hooks 2.0</div><div class="h">Called at order entry</div><div class="s">order-select and order-sign, with prefetch. Cards link back to the full cited proposal.</div></div>
    <div class="q"><div class="n">FHIR R5</div><div class="h">Reads the chart, writes the order</div><div class="s">Conditions, allergies, medications and labs in. ServiceRequest and Provenance out.</div></div>
    <div class="q"><div class="n">DICOMweb</div><div class="h">Prior imaging in the browser</div><div class="s">Studies matched by patient identifier, opened in the browser viewer with their reports.</div></div>
  </div>
  <div class="sub">Try it yourself: <b>Overview → Try it in four steps</b> &nbsp;·&nbsp; ${SITE.replace("https://", "")}</div>`;
export const card26 = (SITE) => `${LOGO}<h1>ProtocolIQ</h1><p>From the clinical question to the scanner setup, with the radiologist in control.</p><div style="display:inline-flex;align-items:center;gap:16px;margin-top:30px;padding:14px 22px 15px;background:#1b2fcb;color:#fff;border-radius:4px"><span style="font-size:17px;font-weight:700;font-stretch:86%;letter-spacing:.08em;text-transform:uppercase;opacity:.85">Try it live</span><span style="font-size:36px;font-weight:800;letter-spacing:-.015em">${SITE.replace("https://", "")}</span></div><div class="sub">Team Slice, Slice Baby &nbsp;·&nbsp; RSNA 2026 Vibe Coding Hackathon &nbsp;·&nbsp; FHIR R5 · DICOMweb · CDS Hooks 2.0</div>`;
