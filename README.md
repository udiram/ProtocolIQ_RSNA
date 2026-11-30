# ProtocolIQ — CT protocoling inside the EHR

RSNA 2026 Vibe Coding Hackathon · team **Slice, Slice Baby**

ProtocolIQ is a plugin that proposes a protocol for every incoming CT order, live, and shows the source behind every choice. It answers three questions, each from its own source:

| Question | Source | How |
|---|---|---|
| **1. Right exam for this indication?** | ACR Appropriateness Criteria rating tables (70 adult CT topics, ~290 scenarios) | BM25 retrieval, then Claude picks the scenario and the best-rated **CT** exam and quotes the rating row |
| **2. Contrast, given kidneys and allergies?** | ACR Manual on Contrast Media (2026) | **Fixed rules, no AI**: eGFR bands, AKI, dialysis, metformin, prior reactions. Each rule quotes the manual's page |
| **3. Which protocol, with what settings?** | UW/GE CT Protocols, Revolution Apex Elite v11 | Claude picks the UW protocol; a second pass turns its pages into a **scanner-console program** (scout, series/groups, timing, kV/mA, coverage speed, recons, reformats) with every value tied to its page |

Every quote and value is checked against its source page; anything not found is flagged in the UI. The radiologist approves, and the approval is written back to FHIR.

## The demo

The web app is a demo EHR ("Cedar EHR") with ProtocolIQ docked as a plugin:

- **Patient chart**: banner (allergies, eGFR, metformin, dialysis, AKI), Summary, Results (eGFR / creatinine trends), Imaging (SIIM DICOMweb thumbnails), Orders. Data comes live from the SIIM hackathon FHIR R5 server.
- **Order entry**: as you type a CT order, the EHR calls ProtocolIQ's **CDS Hooks** `order-select` service and shows its card (rating, better exam with a one-click change, contrast warning). **Sign order** writes a `ServiceRequest` to FHIR and opens the plugin.
- **Plugin**: live streaming recommendation (exam → contrast → protocol → phases → rationale), evidence drawer with the real PDF page highlighted, and a **Scanner setup** tab that walks the technologist through the console step by step.
- **Protocoling queue**: every CT order awaiting a radiologist's protocol.

20 demo orders cover head, neck, chest, chest/abdomen/pelvis, abdomen and urinary tract, with contrast pathways for OK, precautions (contrast allergy, dialysis), high risk (eGFR 14; AKI on metformin), missing or stale labs, and non-contrast. `protocoliq/fhir/seed.py` adds the allergy, AKI, dialysis and borderline-eGFR records to existing synthetic patients (the server wipes uploads nightly, so the app re-seeds on start).

## WintEHR / any EHR

ProtocolIQ is a standard CDS Hooks 2.0 service:

- Discovery: `GET /cds-services` (`protocoliq-order-select`, `protocoliq-order-sign`, with prefetch for patient, conditions, allergies, medications and kidney labs)
- In WintEHR: register an external CDS Hooks service with the app's base URL. Cards link back to the full protocol in ProtocolIQ.

The hook answers in about 0.2 s from the rating tables and contrast rules only; the language model runs in the plugin.

## Run it

```bash
uv sync
cp .env.example .env              # SIIM_API_KEY, ANTHROPIC_API_KEY (+ APP_PASSWORD to require login)
uv run python -m protocoliq.kb.acr                     # fetch ACR rating pages into corpus/acr/
# put Apex_Elite_Manual_V11.pdf and ACR-Manual-on-Contrast-Media.pdf in corpus/
(cd web && npm install && npm run build)
uv run python main.py                                   # http://localhost:8000
uv run pytest
```

Frontend development: `cd web && npm run dev` (proxies `/api` and `/cds-services` to `PIQ_API`, default `http://localhost:8620`).

Deploy: `scripts/deploy.sh` builds the web app and uploads a clean staging copy to Railway (code, built frontend, source PDFs, FHIR snapshot and scanner programs; never `.env`). Secrets live in Railway variables.

## Layout

```
main.py                         entry point (uvicorn main:app or python main.py)
protocoliq/server.py            FastAPI: auth, EHR endpoints, SSE recommendation stream, approve -> FHIR, evidence page images
protocoliq/cds.py               CDS Hooks service
protocoliq/engine/recommend.py  retrieval + streamed Claude decision + assembly
protocoliq/engine/scan_program.py  UW protocol pages -> page-cited scanner program
protocoliq/engine/contrast_rules.py  ACR Contrast Manual rules (iodinated, CT only)
protocoliq/engine/validate.py   quote-in-source check
protocoliq/kb/                  ACR tables, UW manual, Contrast Manual, BM25 search
protocoliq/fhir/                SIIM FHIR client (offline snapshot fallback), patient summary, seed data
web/src/ehr/                    demo EHR: chart, order composer, queue
web/src/plugin/                 ProtocolIQ: live recommendation, scanner console
```

## Sources and limits

- Source documents (ACR, UW, contrast manual) are **not** in this repository: redistribution needs permission. `corpus/` and `data/` are gitignored.
- SIIM event keys stop working Dec 2, 2026 at 6:00 PM CT; the app then reads patient data from its saved FHIR snapshot.
- Contrast rule thresholds and wording still need review by a clinician on the team.
- Decision support only. All data is synthetic.
