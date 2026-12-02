# ProtocolIQ demo: voiceover script

26 lines, 806 words, about 5.5 minutes at an easy pace.

## How to record

- Four clips, in a quiet room (lines grouped below). A phone voice memo is fine; hold it 15 to 20 cm from your mouth, slightly to the side.
- **Pause about two seconds between numbered lines.** The editor cuts at those pauses and spaces the lines evenly, so your pace between lines doesn't matter.
- Fluffed a line? Pause, then read the whole numbered line again from its start. The last complete reading is the one used.
- Read the numbers as words, as written. Don't read the line numbers or the scene notes.
- Calm and conversational, a little slower than feels natural. The timings below are only a guide; the video is re-cut to your read.
- Send the file as it comes off the recorder (m4a, wav or mp3).

**Say it like this:** ProtocolIQ = "protocol I-Q" · FHIR = "fire" · SIIM = "sim" · eGFR = "e-G-F-R" · CDS Hooks = "C-D-S hooks" · DICOMweb = "DYE-com web" · UW = "U-W" · STAT = "stat" · ACR = "A-C-R"

## Lines

### Clip 01–05 · 01-intro.m4a

**01** · _Title card · about 7 s_

> This is ProtocolIQ: CT protocoling that runs inside the EHR, from the order to the scanner.

**02** · _Card: three questions · about 11 s_

> Before any CT is scanned, someone has to settle three things. Is this the right exam? Is IV contrast safe for this patient? And which scanner protocol should run?

**03** · _Card: three sources · about 16 s_

> Protocoling often means checking the ACR guidelines, the contrast manual, and a protocol book over a thousand pages long. ProtocolIQ brings those checks into one workflow, drafts the three answers, and shows the page behind each sourced recommendation.

**04** · _Worklist · about 10 s_

> This is Cedar, a demo EHR, with forty CT orders for synthetic patients read from the SIIM FHIR server. ProtocolIQ lives inside it as a plugin.

**05** · _Worklist: high-risk filter · about 11 s_

> The worklist is sorted by urgency, with contrast safety checked against each patient's record. The high-risk filter brings the orders needing extra review into view before anyone opens them.

### Clip 06–12 · 02-clinical-case.m4a

**06** · _Open Evander Lindqvist · about 9 s_

> Let's open one. Evander Lindqvist is eighty-two, admitted with a lower GI bleed. His eGFR is twenty-eight, and he takes metformin.

**07** · _Live run · about 9 s_

> I'll run the proposal live. The panel works through the exam, contrast safety, and the scanner protocol, showing progress as the answer is prepared.

**08** · _Bottom line · about 13 s_

> Seconds later, the panel leads with the decision that needs attention: contrast is high risk. The quote check tells us which passages were found on their cited pages. That verifies the citation, not the clinical choice.

**09** · _Reasoning · about 7 s_

> The supporting rationale is one click away. The main view keeps the recommendation and the decision in front of you.

**10** · _Right exam · about 8 s_

> Right exam? ACR rates this CT angiogram eight out of nine for this scenario, so the order stands as written.

**11** · _Contrast safe · about 9 s_

> Contrast safe? This answer doesn't come from a language model at all. It comes from fixed rules taken from the ACR Manual on Contrast Media.

**12** · _Contrast rules and page · about 24 s_

> For this patient, the panel flags renal precautions, emergency context, and metformin. Prophylaxis is recommended at this level of kidney function. If contrast is needed for a life-threatening diagnosis, kidney function alone should not prevent it. Metformin is held for forty-eight hours, with renal function checked before restarting. Each rule links to its highlighted passage in the manual.

### Clip 13–18 · 03-handoff-and-order-entry.m4a

**13** · _Which protocol · about 11 s_

> Which protocol? The UW active-bleeder CT angiogram, in the version for patients under two hundred fifty pounds. Evander weighs one hundred sixty-seven pounds.

**14** · _Protocol evidence · about 10 s_

> Sourced settings, from contrast dose to bolus tracking, link to the manual page they came from. Click one, and the page opens with the quoted words highlighted.

**15** · _Scanner setup · about 20 s_

> For the technologist, the same protocol becomes a guided setup: patient prep, scout, each series, then contrast, injector settings and reconstructions. It is clearly marked as a draft until a radiologist approves it. Sourced values keep their page links, and missing details are left for local confirmation.

**16** · _Approve · about 17 s_

> The radiologist makes the call. Because contrast is high risk here, they first confirm they have reviewed that risk. Approval writes the protocol to FHIR as a ServiceRequest with a Provenance record, and creates a printable protocol label. The next action opens the approved scanner setup.

**17** · _Order entry: patient · about 9 s_

> ProtocolIQ also reaches the ordering clinician earlier, at order entry, through the CDS Hooks standard. Zackary Schultz has acute kidney injury.

**18** · _Order entry: CDS card · about 25 s_

> Here the clinician requests a non-contrast CT for right lower quadrant pain, fever and leukocytosis, with suspected appendicitis. Before signing, the card rates that exam six out of nine. The better-rated option uses IV contrast, which is high risk for this patient. The card shows both and leaves the choice to the clinician. This preview uses guideline tables and fixed rules, with no model call.

### Clip 19–26 · 04-context-and-close.m4a

**19** · _Patient chart · about 8 s_

> The patient chart is read live from FHIR R5: problems, medications, allergies, and the kidney function trend.

**20** · _DICOM viewer · about 8 s_

> Prior imaging comes over DICOMweb and opens in the browser viewer, with window presets and navigation through the available images and series.

**21** · _Ask ProtocolIQ · about 11 s_

> You can ask about the patient in plain language. The assistant is given this patient's record and the source documents. Its answers include citations that open the supporting passages for review.

**22** · _Protocol library · about 9 s_

> The protocol library holds all one hundred sixty-seven UW protocols, with a source-linked assistant for questions about the manuals.

**23** · _How it works (Overview diagram) · about 23 s_

> For a specified CT order, ProtocolIQ reads the chart and searches for candidate ACR scenarios and protocols. The language model selects from those candidates, while contrast decisions come from separate fixed rules. The output is checked against the cited pages. Missing evidence is flagged for the radiologist, and an order without enough detail asks for clarification.

**24** · _Card: results · about 19 s_

> On the twenty synthetic development cases used while building the prototype, it selected the expected UW protocol and size version twenty out of twenty times. That is a development check, not held-out clinical validation. The next step is independent clinical evaluation and measurement of the workflow benefit.

**25** · _Card: standards · about 11 s_

> The integration uses CDS Hooks, FHIR and DICOMweb. The demo shows the workflow inside an EHR, and the Overview has a four-step tour so you can try it yourself.

**26** · _End card · about 9 s_

> ProtocolIQ. From the clinical question to the scanner setup, with the radiologist in control.
