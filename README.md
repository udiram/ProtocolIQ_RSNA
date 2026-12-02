<div align="center">

# ProtocolIQ

**Guideline-grounded CT protocoling, from clinical order to technologist-ready scanner setup — inside the EHR.**

RSNA 2026 Vibe Coding Hackathon · team **Slice, Slice Baby**

[![CI](https://github.com/udiram/ProtocolIQ_RSNA/actions/workflows/ci.yml/badge.svg)](https://github.com/udiram/ProtocolIQ_RSNA/actions/workflows/ci.yml)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![FHIR R5](https://img.shields.io/badge/HL7%20FHIR-R5-E44D26)
![CDS Hooks 2.0](https://img.shields.io/badge/CDS%20Hooks-2.0-1b2fcb)
![DICOMweb](https://img.shields.io/badge/DICOMweb-0f3d36)
![Development answer key 20/20](https://img.shields.io/badge/dev%20answer%20key-20%2F20-136c3c)

**[▶ Watch the demo (2:46)](https://github.com/udiram/ProtocolIQ_RSNA/releases/download/v0.1.0-rsna-2026/ProtocolIQ_Demo_Submission.mp4)** · **[Full walkthrough (5:41)](https://github.com/udiram/ProtocolIQ_RSNA/releases/download/v0.1.0-rsna-2026/ProtocolIQ_Walkthrough_Full.mp4)** · **[Try it live](https://protocoliq.up.railway.app/#/about)** (no sign-in)

[How it works](#how-it-works) · [Run it](#quick-start) · [Results](#does-it-pick-the-right-protocol) · [Release](https://github.com/udiram/ProtocolIQ_RSNA/releases/tag/v0.1.0-rsna-2026)

[![ProtocolIQ: a high-risk contrast order with the rules that fired, each linked to its ACR Contrast Manual page. Click to watch the demo.](docs/screenshots/hero.png)](https://github.com/udiram/ProtocolIQ_RSNA/releases/download/v0.1.0-rsna-2026/ProtocolIQ_Demo_Submission.mp4)

</div>

---

## The problem

Before a CT is scanned, someone (usually a radiologist) has to settle three things for each order:

1. **Is this the right exam** for the indication?
2. **Is IV contrast safe** for this patient, given their kidneys, allergies and medications?
3. **Which scanner protocol** should run, with what settings?

In many departments this is still largely manual: one order at a time, checked against appropriateness guidelines, the
chart, and a protocol manual of more than a thousand pages, often between reads.

## What ProtocolIQ does

ProtocolIQ is a **plugin that sits inside the EHR**. As each CT order arrives it drafts all three answers, shows the
source page behind each answer, and leaves the decision with the radiologist. Each question is answered from its own
source, in its own way:

| Question | Source | How it is decided |
|---|---|---|
| **Right exam?** | ACR Appropriateness Criteria rating tables (210 adult topics, ~900 scenarios with a CT option) | BM25 retrieval, then a language model picks the scenario and the best-rated **CT** exam and quotes the rating row |
| **Contrast safe?** | ACR Manual on Contrast Media (2026) | **Fixed rules, no model**: eGFR bands, AKI, dialysis, metformin, prior reactions, and the order's priority. Each rule quotes its manual page |
| **Which protocol?** | UW/GE CT Protocols, Revolution Apex Elite v11 | The model picks the UW protocol (including the size variant); a second pass turns its pages into a **scanner-console program**, each value linked to the page it was read from |

Each quoted passage is checked against the page it cites, and anything whose quote cannot be found there is flagged in
the UI rather than hidden. That check proves the citation, not the clinical choice: the radiologist reviews, approves or
edits, and the approval is written back to the order in FHIR.

### Who gets what

| Who | Where | What they get |
|---|---|---|
| **Ordering clinician** | A CDS Hooks card in their own EHR, while the order is still a draft | How ACR rates this exam for this indication, a better CT if ACR calls one usually appropriate (rated 7–9, one-click change), and any contrast risk on the record |
| **Radiologist** | The protocoling worklist, with ProtocolIQ docked beside it | Exam, contrast decision and protocol in about ten seconds, each with its evidence; approve or edit, then `J` / `K` to the next order |
| **CT technologist** | The *Scanner setup* tab and the protocol library | The approved protocol in the order the console asks for it, each value linked to the manual page it was read from |

## A tour of the demo

The web app is a demo EHR, **Cedar EHR**, with ProtocolIQ docked inside it as a guest. Patient data comes live from the
SIIM hackathon FHIR R5 server; images come from its DICOMweb endpoint.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/worklist.png" alt="Protocoling worklist sorted by urgency, with the IV contrast check shown on each order"></td>
<td width="50%"><img src="docs/screenshots/scanner.png" alt="Scanner setup: recon settings for a CTA, each value linked to its UW manual page, with the cited page open beside it"></td>
</tr>
<tr>
<td><b>Protocoling worklist.</b> Every CT order awaiting a protocol, most urgent first, with the contrast check already run on each record. Filter to STAT, contrast high risk, or precautions and labs needed.</td>
<td><b>Scanner setup.</b> The chosen protocol as a guided console walkthrough: scout, series, timing, contrast, recons and reformats, each value linked to the page it was read from. It stays marked as a draft until a radiologist approves.</td>
</tr>
</table>

- **Order entry with CDS Hooks.** As soon as a CT exam is typed, the form calls ProtocolIQ's `order-select` service and
  shows its card (two example orders are one click away). *Sign order* writes a `ServiceRequest` to FHIR and opens the
  plugin.
- **Live proposal.** Exam → contrast → protocol → phases stream in; one line up top says whether anything needs a
  decision, and the evidence opens beside each answer with the real PDF page highlighted. Once approved, the proposal
  leads straight to *Scanner setup*.
- **Patient chart.** Banner (allergies, eGFR, metformin, dialysis, AKI), summary, eGFR/creatinine trends, imaging and orders.
- **DICOM viewer.** SIIM DICOMweb studies with real-unit window/level, CT presets, cine and the matched report
  (including PDF reports stored inside DICOM objects).
- **Ask ProtocolIQ** per patient, and a **protocol library** chat across all UW protocols. Answers cite the FHIR record
  and the three sources sentence by sentence; each citation opens the passage it rests on.
- **Overview page** (`#/about`) with live corpus counts, the latest eval result and a four-step guided tour that opens
  real cases. The live demo is open to everyone; a local install can require a password by setting `APP_PASSWORD`.
  Deep links such as `#/queue/<order>/setup` (scanner setup) and `#/p/<patient>/orders/new` (order form) work anywhere.
- **Works on a phone.** The plugin scrolls as one panel with its tabs pinned.
- **First-visit walkthrough.** The 2:46 narrated demo opens once per browser, with captions, a sound button and an immediate skip. Replay it from Overview. The video is served by the app itself.
- **About Us.** The team page (`#/team`) introduces Udbhav Ram and Ran Zhang, with profiles and portraits from the [Zhang Lab](https://zhanglab.up.railway.app/people/).

The demo set has 40 CT orders across head, neck, chest, chest/abdomen/pelvis, abdomen and urinary tract, covering the contrast
pathways the rules handle: OK, precautions (contrast allergy, dialysis), high risk (eGFR 14; AKI on metformin), missing or stale
labs, and non-contrast. [`protocoliq/fhir/seed.py`](protocoliq/fhir/seed.py) adds those records to existing synthetic
patients on start, since the hackathon server wipes uploads nightly.

## How it works

```mermaid
flowchart TD
    order["CT order<br/>(FHIR ServiceRequest)"] --> summary["Patient summary<br/>labs · allergies · meds"]
    order --> retrieve["BM25 retrieval<br/>ACR scenarios + UW protocols"]
    summary --> rules["Contrast rules<br/>ACR Contrast Manual<br/><i>fixed rules, no model</i>"]
    retrieve --> model["Language model<br/>pick scenario, exam, protocol<br/>quote each source"]
    summary --> model
    model --> program["Scanner program<br/>protocol pages → console steps"]
    rules --> check{"Every quote found<br/>on its cited page?"}
    model --> check
    program --> check
    check --> panel["Proposal in the EHR<br/>flags + evidence"]
    panel --> rad(["Radiologist approves / edits"])
    rad --> fhir["Written back to FHIR"]
```

Design choices that make the output checkable:

- **Rules decide contrast, not the model.** The contrast answer comes from fixed rules alone, and the panel says which
  answers came from rules and which from the model. The rules follow the manual's emergency guidance too: a STAT order
  is not held for a missing or old eGFR, and poor kidney function alone does not withhold contrast for a life-threatening
  diagnosis (ACR Contrast Manual pp. 46 and 48).
- **Risk and gaps need an explicit sign-off.** Approving a protocol with high-risk contrast, or with evidence gaps (no
  ACR scenario matched, no protocol, a quote not found on its page), requires the radiologist to acknowledge them, and
  the server enforces it. The contrast agent is read from the exam itself, never from the request.
- **One atomic write-back.** The approved `ServiceRequest` (acknowledgment in its note) and a `Provenance` naming the
  radiologist as verifier and ProtocolIQ as assembler go to FHIR in one transaction. Ids are fixed so a retry is safe,
  and a partial write is reported as one.
- **Quotes are verified.** [`engine/validate.py`](protocoliq/engine/validate.py) checks each cited passage against the
  source page text; unsupported fields are flagged rather than hidden.
- **Small, inspectable retrieval.** BM25 over the ACR scenarios and UW protocols, no vector database.
- **Asks instead of guessing.** An order with no body region or protocol in it ("CT", "pain") gets no model call: the
  plugin asks for clarification, and approving it needs a hand-picked protocol, a note and the review tick.
- **One source of truth for labs.** The chart summary, the results trend and the contrast rules read kidney labs through
  the same selector; two values recorded at the same time are shown as a conflict, and the worse one is used.
- **Degrades gracefully.** If the SIIM server or the model is unavailable, the app reads a saved snapshot and says so in
  the header ("snapshot") or on the proposal ("saved"); contrast is always re-checked by the rules.

### Standards it speaks

ProtocolIQ is a standard **CDS Hooks 2.0** service, so any EHR that speaks the spec (for example WintEHR or the public
CDS Hooks sandbox) can call it:

- Discovery at `GET /cds-services`: `protocoliq-order-select` and `protocoliq-order-sign`, with prefetch for patient,
  conditions, allergies, medications and kidney labs.
- The hook answers in about 0.2 s from the rating tables and contrast rules alone; the language model runs only in the
  plugin. When a better-rated exam needs contrast the order did not, the card checks the patient against that exam too.
- **It abstains rather than guesses.** No rating is given for patients under 18 (only adult ACR tables are loaded), for
  an exam that names no body region, for an indication too general to match, or when no ACR topic is about the
  indication. Negated context ("not pregnant", "no history of trauma") is ignored. Anything the EHR did not send, or
  sent unreadable, is listed on the card instead of being read as "none on record".
- **It does not assume what the order never said.** A topic's other ACR scenarios stay in play unless the order states
  at least half of what sets the chosen one apart (gross vs microscopic hematuria, fever and leukocytosis for
  appendicitis, PE pretest probability). While several remain, the card names none of them, gives the rating across all
  of them (one number if they agree, a range if not), lists them as possibilities and offers no exam change.
- **Read-only by default.** `order-select` never writes. `order-sign` adds an order to the worklist only when the caller
  sends `Authorization: Bearer <CDS_INGEST_TOKEN>`; with the variable unset, nothing from outside can add orders.
- CORS preflights are answered for browser clients, and the hook only calls back to public FHIR servers.

It reads **FHIR R5** (patients, labs, allergies, medications, conditions), writes orders and approvals back as
`ServiceRequest` (with `Provenance`), and reads studies, series and pixel data over **DICOMweb**.

## Does it pick the right protocol?

[`eval/run_eval.py`](eval/run_eval.py) runs the 20-case worklist
([`protocoliq/worklist_20.json`](protocoliq/worklist_20.json): real exam names and reason-for-exam wording, synthetic
patients) live against its answer key.

| Metric | Result (Dec 2, 2026) |
|---|---|
| Expected UW protocol chosen, including size variant (e.g. Dual Energy under / over 250 lbs) | **20 / 20** |
| Protocol citation found on its page | 20 / 20 |
| Matched to an ACR exam | 20 / 20 |
| Median time per order | 11.1 s |

> [!IMPORTANT]
> This is a **development answer key**, not a clinical validation. The 20 cases were written and used while the system was
> being built, so the result shows the pipeline reaches the intended protocol on known cases; it does not measure accuracy
> on unseen orders, and no radiologist-reviewed prospective evaluation has been done.

Full per-case results are in [`eval/results.json`](eval/results.json).

```bash
uv run python -m eval.run_eval
```

## Quick start

**Prerequisites:** Python 3.12+ with [uv](https://docs.astral.sh/uv/), Node 22+, and the source documents (see
[Source documents](#source-documents-and-limits)).

```bash
uv sync
```

```bash
cp .env.example .env    # then fill in the keys it lists
```

```bash
uv run python -m protocoliq.kb.acr    # fetch the ACR rating pages into corpus/acr/
```

Put `Apex_Elite_Manual_V11.pdf` and `ACR-Manual-on-Contrast-Media.pdf` in `corpus/`, then build the frontend and start
the server:

```bash
(cd web && npm install && npm run build)
```

```bash
uv run python main.py    # http://localhost:8000
```

### Configuration

All settings are read from `.env` (see [`.env.example`](.env.example)):

| Variable | Required | Purpose |
|---|---|---|
| `SIIM_API_KEY` | yes | SIIM hackathon FHIR + DICOMweb access |
| `FHIR_BASE_URL` | no | FHIR server (default: the SIIM hackathon server) |
| `LLM_API_KEY` | yes | Key for the language model |
| `LLM_MODEL` | no | Which model to call (default in [`protocoliq/llm.py`](protocoliq/llm.py)) |
| `APP_PASSWORD` | no | Require a team password to open the app |
| `SESSION_SECRET` | no | Signs the login cookie (defaults to `APP_PASSWORD`) |
| `PUBLIC_URL` | no | Base URL that CDS cards link back to |
| `CDS_INGEST_TOKEN` | no | Lets an outside EHR add orders through `order-sign` (unset: the hook is read-only) |
| `APP_TZ` | no | Hospital time zone for "today", order times and lab ages (default `America/Chicago`) |
| `CORPUS_DIR` | no | Where the source documents live (default `corpus/`) |

## Development

```bash
uv run pytest            # rules, retrieval, citation checks, rate limiting, CDS cards
```

```bash
uv run ruff check .      # Python lint
```

```bash
cd web && npm run dev    # Vite dev server; proxies /api and /cds-services to PIQ_API (default http://localhost:8620)
```

With the source documents in `corpus/` the whole suite runs (125 tests). Tests marked `corpus` read those documents and
skip themselves without them, so a fresh clone and CI run the other 75
([`.github/workflows/ci.yml`](.github/workflows/ci.yml): ruff, pytest, web lint and build).

**Offline snapshot.** `uv run python -m protocoliq.snapshot` re-seeds the worklist and saves every demo patient's record,
labs, reports and images under `data/`; `--proposals` also saves one proposal per demo order. The app falls back to these
only when a live source fails.

**Deploy.** [`scripts/deploy.sh`](scripts/deploy.sh) builds the web app and uploads a clean staging copy to Railway
(code, built frontend, source PDFs, FHIR and image snapshot, scanner programs). It never ships `.env` and refuses to
deploy if a key is found in the staged files; secrets live in Railway variables.

**Demo video.** [`demo/`](demo/README.md) holds the narration script, the Playwright recorder and the build that produced
`ProtocolIQ_demo.mp4` and its captions (`ProtocolIQ_demo.srt`). The short submission cut, both caption files and the
thumbnail are attached to the [v0.1.0-rsna-2026 release](https://github.com/udiram/ProtocolIQ_RSNA/releases/tag/v0.1.0-rsna-2026).

## Project structure

```
ProtocolIQ_RSNA/
├── main.py                      entry point (python main.py, or uvicorn main:app)
├── protocoliq/                  backend (FastAPI)
│   ├── server.py                auth, EHR endpoints, SSE proposal stream, approve → FHIR, evidence page images
│   ├── cds.py                   CDS Hooks 2.0 service (order-select, order-sign)
│   ├── engine/
│   │   ├── recommend.py         retrieval + model decision + assembly, streamed
│   │   ├── contrast_rules.py    ACR Contrast Manual rules (iodinated, CT only)
│   │   ├── scan_program.py      UW protocol pages → page-cited scanner program
│   │   └── validate.py          quote-in-source check
│   ├── kb/                      ACR tables, UW manual, Contrast Manual, BM25 search
│   ├── fhir/                    FHIR client (with snapshot fallback), patient summary, seed data
│   ├── imaging.py               DICOMweb studies, series, real-unit pixels, PDF reports
│   ├── chat.py                  grounded chat with sentence-level citations
│   ├── llm.py                   the one module that talks to the language model
│   ├── siim.py                  one gate for every SIIM request (concurrency, rate limit, retries)
│   ├── snapshot.py              offline snapshot of records, images and proposals
│   ├── worklist.py              the 20-case worklist and its answer key
│   └── demo_orders.py           the demo CT orders
├── web/src/                     frontend (React 19, Vite, Tailwind v4)
│   ├── App.tsx                  Cedar EHR shell and routing
│   ├── ehr/                     worklist, patients, chart, protocol library
│   ├── plugin/                  ProtocolIQ: live proposal, scanner setup
│   ├── viewer/                  DICOM study browser and viewer
│   ├── chat/                    grounded chat
│   ├── Source.tsx               evidence viewer (cited PDF page, highlighted quote)
│   └── About.tsx                overview page
├── tests/                       pytest suite
├── eval/                        answer-key eval and latest results
├── demo/                        demo video and its recorder
├── docs/screenshots/            images used in this README
├── scripts/deploy.sh            Railway deploy
├── PRODUCT.md                   product brief: users, purpose, principles
└── DESIGN.md                    design system: colour, type, components
```

## Source documents and limits

- **Source documents are not in this repository.** The ACR rating pages, the ACR Manual on Contrast Media and the UW/GE
  protocol manual need permission to redistribute, so `corpus/` and `data/` are gitignored.
- **Synthetic data only.** All patients are synthetic, from the SIIM hackathon server. No real patients, sites or
  deployments are implied.
- **Decision support only.** The radiologist approves every protocol. Contrast rule thresholds and wording still need
  review by a clinician on the team.
- **Images are matched to a chart by the FHIR record's identifier** (DICOM PatientID), never by name.
- **SIIM event keys expire Dec 2, 2026 at 6:00 PM CT.** After that the app reads records and images from its snapshot,
  the header shows "snapshot", and FHIR writes (signing, approving) are kept in the app only, which it says.

## Acknowledgements

Built for the RSNA 2026 Vibe Coding Hackathon. Thanks to SIIM for the hackathon FHIR and DICOMweb servers, the American
College of Radiology for the Appropriateness Criteria and the Manual on Contrast Media, and the University of Wisconsin
for the UW/GE CT protocol manual.
