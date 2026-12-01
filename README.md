# ProtocolIQ — CT protocoling inside the EHR

RSNA 2026 Vibe Coding Hackathon · team **Slice, Slice Baby**

Before a CT is scanned, a radiologist settles three things for every order: is this the right exam for the indication, is IV contrast safe for this patient, and which scanner protocol to run. It is done by hand, one order at a time, from guidelines and a protocol manual hundreds of pages long. ProtocolIQ is a plugin that drafts all three as the order arrives, shows the source behind every choice, and leaves the decision with the radiologist.

| Who | Where | What they get |
|---|---|---|
| **Ordering clinician** | A CDS Hooks card in their own EHR, while the order is still a draft | How ACR rates this exam for this indication, the better-rated CT if there is one, and any contrast risk on the record |
| **Radiologist** | The protocoling queue and the docked plugin | The exam, the contrast decision and the UW protocol in about ten seconds, each expandable to its evidence; approve or edit |
| **CT technologist** | The scanner setup tab and the protocol library | The approved protocol in the order the console asks for it, every value linked to its manual page |

The app's **Overview** page (`#/about`) says the same with live numbers and links into each workflow.

It answers three questions, each from its own source:

| Question | Source | How |
|---|---|---|
| **1. Right exam for this indication?** | ACR Appropriateness Criteria rating tables (210 adult topics, about 900 scenarios with a CT option) | BM25 retrieval, then Claude picks the scenario and the best-rated **CT** exam and quotes the rating row |
| **2. Contrast, given kidneys and allergies?** | ACR Manual on Contrast Media (2026) | **Fixed rules, no AI**: eGFR bands, AKI, dialysis, metformin, prior reactions. Each rule quotes the manual's page |
| **3. Which protocol, with what settings?** | UW/GE CT Protocols, Revolution Apex Elite v11 | Claude picks the UW protocol; a second pass turns its pages into a **scanner-console program** (scout, series/groups, timing, kV/mA, coverage speed, recons, reformats) with every value tied to its page |

Every quote and value is checked against its source page; anything not found is flagged in the UI. The radiologist approves, and the approval is written back to FHIR.

## The demo

The web app is a demo EHR ("Cedar EHR") with ProtocolIQ docked as a plugin:

- **Patient chart**: banner (allergies, eGFR, metformin, dialysis, AKI), Summary, Results (eGFR / creatinine trends), Imaging (SIIM DICOMweb thumbnails), Orders. Data comes live from the SIIM hackathon FHIR R5 server.
- **Order entry**: as you type a CT order, the EHR calls ProtocolIQ's **CDS Hooks** `order-select` service and shows its card (rating, better exam with a one-click change, contrast warning). **Sign order** writes a `ServiceRequest` to FHIR and opens the plugin.
- **Plugin**: live streaming recommendation (exam → contrast → protocol → phases → rationale), evidence drawer with the real PDF page highlighted, and a **Scanner setup** tab that walks the technologist through the console step by step.
- **Protocoling queue**: every CT order awaiting a radiologist's protocol, most urgent first, with the contrast check already run on each record (filter to STAT, contrast high risk, or precautions / labs needed).
- **Image viewer**: SIIM DICOMweb studies with real-unit window/level, CT presets, cine, and the matched report. Reports stored as PDFs inside DICOM objects open as pages.
- **Ask ProtocolIQ** (per patient) and the **Protocol library** chat: answers cite the FHIR record and the three sources sentence by sentence; every number opens the exact passage.

20 demo orders cover head, neck, chest, chest/abdomen/pelvis, abdomen and urinary tract, with contrast pathways for OK, precautions (contrast allergy, dialysis), high risk (eGFR 14; AKI on metformin), missing or stale labs, and non-contrast. `protocoliq/fhir/seed.py` adds the allergy, AKI, dialysis and borderline-eGFR records to existing synthetic patients (the server wipes uploads nightly, so the app re-seeds on start).

## WintEHR / any EHR

ProtocolIQ is a standard CDS Hooks 2.0 service:

- Discovery: `GET /cds-services` (`protocoliq-order-select`, `protocoliq-order-sign`, with prefetch for patient, conditions, allergies, medications and kidney labs)
- In WintEHR: register an external CDS Hooks service with the app's base URL. Cards link back to the full protocol in ProtocolIQ.

The service answers CORS preflights, so browser-based clients such as the public CDS Hooks sandbox can call it. The hook answers in about 0.2 s from the rating tables and contrast rules only; the language model runs in the plugin. When the better-rated exam needs IV contrast and the order did not, the card checks the patient against that exam too and says so (for example AKI or eGFR < 30). The hook only calls back to public FHIR servers, never private addresses.

## Does it pick the right protocol?

`eval/run_eval.py` runs the 20-case worklist (`protocoliq/worklist_20.json`: real exam names and reason-for-exam wording, synthetic patients) live against its answer key. Latest run (Dec 1, 2026): **20 / 20** expected UW protocols, including the size version (Dual Energy under 250 lbs vs Over 250 lbs), each with a verified citation, all 20 matched to an ACR scenario, median 12 seconds per order. Separately, all 40 demo orders were run on the deployed site: every one completed, in about 10 seconds each.

```bash
uv run python -m eval.run_eval
```

## Run it

```bash
uv sync
cp .env.example .env              # SIIM_API_KEY, ANTHROPIC_API_KEY (+ APP_PASSWORD to require login)
uv run python -m protocoliq.kb.acr                     # fetch ACR rating pages into corpus/acr/
# put Apex_Elite_Manual_V11.pdf and ACR-Manual-on-Contrast-Media.pdf in corpus/
(cd web && npm install && npm run build)
uv run python main.py                                   # http://localhost:8000
uv run pytest                                           # rules, retrieval, citation checks, rate limiting, CDS card
```

Frontend development: `cd web && npm run dev` (proxies `/api` and `/cds-services` to `PIQ_API`, default `http://localhost:8620`).

Deploy: `scripts/deploy.sh` builds the web app and uploads a clean staging copy to Railway (code, built frontend, source PDFs, the FHIR and image snapshot, scanner programs and saved fallback proposals; never `.env`). Secrets live in Railway variables.

Snapshot: `uv run python -m protocoliq.snapshot` re-seeds the worklist and saves every demo patient's record, labs, reports and images under `data/`; `--proposals` also saves one proposal per demo order. The app reads these only when the live source fails: the FHIR and image server (the header then says "snapshot"), or the model (the proposal is then labelled as saved, and contrast is still re-checked by the rules).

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
protocoliq/siim.py              one gate for every SIIM request: 4 in flight, 10/s, 429 and gateway retries
protocoliq/imaging.py           DICOMweb studies, series, real-unit pixels, PDF reports
protocoliq/chat.py              grounded chat with sentence-level citations
protocoliq/worklist.py          the 20-case worklist and its answer key
web/src/ehr/                    demo EHR: chart, order composer, queue
web/src/plugin/                 ProtocolIQ: live recommendation, scanner console
```

## Sources and limits

- Source documents (ACR, UW, contrast manual) are **not** in this repository: redistribution needs permission. `corpus/` and `data/` are gitignored.
- SIIM event keys stop working Dec 2, 2026 at 6:00 PM CT; the app then reads patient records and the saved image studies from its snapshot and the header shows "snapshot" instead of "live". Writes to FHIR (signing, approving) are then kept in the app only, and it says so.
- Images are matched to a chart by the identifier on the FHIR record (DICOM PatientID), never by name.
- Contrast rule thresholds and wording still need review by a clinician on the team.
- Decision support only. All data is synthetic.
