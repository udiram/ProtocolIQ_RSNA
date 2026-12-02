---
version: 1
slug: "web-src"
primary_target: "web/src"
related_targets: []
---

# Surface brief: ProtocolIQ web app (web/src)

Scope: the whole app (Cedar EHR shell, worklist, order workspace, ProtocolIQ panel, chart, patients, library, viewer, overview). Mode: Operate.
Audience and job: a radiologist clearing the CT protocoling worklist; secondary, the ordering clinician and CT technologist. Judges watch a recorded video.
Constraints: every feature stays; laptop widths (1024 to 1440) must hold; names ProtocolIQ and Cedar EHR stay.
Chosen by the user on 2026-12-01: Dispensing Label (structured question, after the decision page closed twice).

## Direction contract

THESIS: A protocol is dispensed to a patient, so every decision reads like a medication label: black on white, nothing faint. It refuses the grey-on-black dashboard with tinted pills and three squeezed columns.

OWN-WORLD: White label stock on a cool grey bench. Evergreen host bar (Cedar EHR), ultramarine for ProtocolIQ only. One grotesque (Archivo) in two widths: normal for text, narrowed capitals for label heads and stickers. Square 4px corners, 1px rules, 2px ink rules under label heads. Red and yellow appear only as solid stickers (and as the dashed threshold lines on the eGFR chart); a number or word is never coloured to carry status. Focus and form accents are ink in the host and ultramarine inside ProtocolIQ.

STORY: The radiologist sees the worklist, opens an order, reads one verdict line and three short answers, opens the evidence and cited page only for what needs checking, approves, and moves to the next order.

FIRST VIEWPORT: Host bar on top. Worklist list at left (about 380px). Right: patient strip, then the ProtocolIQ sheet: a verdict line, the three answers as rows, and the approve bar with the primary action at bottom left. Evidence and the cited page open below the rows on demand (a flagged answer opens on its own); the reasoning is closed by default (revised 2026-12-01 at the user's request for a less dense panel).

SIGNATURE: Tall-man lettering on WITH / WITHOUT contrast and ANGIO in every exam name; solid auxiliary stickers for exceptions only; an approval prints as a protocol label (the one authored motion).

RAISES: two text sizes (meta 12px, ui 14px) carry working screens, rank by weight, width and rule, with one stated exception: the lead size (17px) for the answer line and the patient's name, and the title size for a page's own heading (timetable); worklist columns never move (split-flap); destructive actions sit alone (console); nothing disappears, approved orders stay stamped (ticket wallet); opened orders stay marked (catalog).

FORM: candidate 7 of 7 on the grounded list; seed:d06a7bbd40c537b6.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
