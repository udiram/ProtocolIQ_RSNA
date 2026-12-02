# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the radiologist protocoling CT orders.** Between reads at a workstation, they clear a queue of
  pending CT orders: is this the right exam, is IV contrast safe for this patient, which scanner protocol.
  Each order should take seconds, and every answer must be checkable against its source.
- **Secondary: the ordering clinician.** While signing a CT order in the EHR they see one advice card
  (CDS Hooks `order-select`).
- **Secondary: the CT technologist.** After a protocol is approved they set up the scanner from it.
- **Audience for the demo:** RSNA 2026 Vibe Coding Hackathon judges, who mostly watch a recorded video.
  Confirmed with the user on 2026-12-01.

## Product Purpose

ProtocolIQ is a CT protocoling plugin that sits inside an EHR. For each CT order it answers three questions
from three sources: the right exam (ACR Appropriateness Criteria), contrast safety (ACR Manual on Contrast
Media, applied as fixed rules with no AI), and the scanner protocol (UW/GE CT Protocols v11). The radiologist
approves, edits or overrides; approval writes back to the order in FHIR. Success is a radiologist trusting a
proposal because they can see the cited page behind every value.

## Positioning

Every value in a proposal carries a quote that was found on its cited page, and the contrast decision is
made by fixed rules, not by the model. It is delivered as a plugin (CDS Hooks 2.0, FHIR R5, DICOMweb), not as
a separate application.

## Operating Context

- Demo host EHR is "Cedar EHR" with synthetic patients read from the SIIM hackathon FHIR R5 server.
- Screens: protocoling queue, patient chart (summary, results, imaging, orders, ask), the ProtocolIQ panel
  (recommendation, scanner setup), source viewer, DICOM viewer, protocol library with chat, overview page.
- Team "Slice, Slice Baby". Live deployment on Railway behind a team password.
- Laptop-width windows (about 1024 to 1440 px) are the common case; the app must hold together there.

## Capabilities and Constraints

- Frontend: React 19, Vite, Tailwind v4, lucide-react, hash routing. No component library.
- The "plugin inside an EHR" framing is the product and must stay visible: ProtocolIQ is a guest in the host.
- Clinical status has three meanings only: safe, needs attention, high risk.
- Decision support only; the radiologist approves. Contrast thresholds still need a clinician's sign-off.
- All features and data stay through any redesign (user, 2026-12-01: "anything goes" on layout and look).

## Brand Commitments

- Names stay: "ProtocolIQ" and "Cedar EHR".
- Plain, clinical wording. No marketing language inside the tool.

## Evidence on Hand

- 40 demo CT orders across 38 synthetic patients; answer-key eval 20/20 (`eval/results.json`).
- 210 ACR topics, 901 scenarios with a CT option, 167 UW protocols (live counts on the Overview page).
- Demo video at `demo/ProtocolIQ_demo.mp4` (recorded on the previous interface).
- No real patients, customers or deployments exist; none may be implied.

## Product Principles

1. The answer first, the evidence one click away.
2. Show what was decided by rules and what was proposed by a model, and never blur the two.
3. The radiologist is always the one who approves.
4. A guest in the EHR: fit the host's workflow, don't replace it.
5. Dense enough for daily work, clear enough for a first look.

## Accessibility & Inclusion

Status is never carried by colour alone (icon or word alongside). Keyboard focus is visible. Motion respects
`prefers-reduced-motion`.
