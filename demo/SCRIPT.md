# ProtocolIQ demo: voiceover script

26 lines, 783 words, about 5 minutes at an easy pace.

## How to record

- One take, top to bottom, in a quiet room. A phone voice memo is fine; hold it 15 to 20 cm from your mouth, slightly to the side.
- **Pause about two seconds between numbered lines.** The editor cuts at those pauses and spaces the lines evenly, so your pace between lines doesn't matter.
- Fluffed a line? Pause, then read the whole numbered line again from its start. The last complete reading is the one used.
- Read the numbers as words, as written. Don't read the line numbers or the scene notes.
- Calm and conversational, a little slower than feels natural. The timings below are only a guide; the video is re-cut to your read.
- Send the file as it comes off the recorder (m4a, wav or mp3).

**Say it like this:** ProtocolIQ = "protocol I-Q" · FHIR = "fire" · SIIM = "sim" · eGFR = "e-G-F-R" · CDS Hooks = "C-D-S hooks" · DICOMweb = "DYE-com web" · UW = "U-W" · STAT = "stat" · ACR = "A-C-R"

## Lines

**01** · _Title card · about 7 s_

> This is ProtocolIQ: CT protocoling that runs inside the EHR, from the order to the scanner.

**02** · _Card: three questions · about 11 s_

> Before any CT is scanned, someone has to settle three things. Is this the right exam? Is IV contrast safe for this patient? And which scanner protocol should run?

**03** · _Card: three sources · about 17 s_

> Today a radiologist works that out by hand, order after order, from the ACR guidelines, the contrast manual, and a protocol book over a thousand pages long. ProtocolIQ drafts all three answers from those same sources, and shows you the page behind every one.

**04** · _Worklist · about 10 s_

> This is Cedar, a demo EHR, with forty CT orders for synthetic patients pulled from the SIIM FHIR server. ProtocolIQ lives inside it as a plugin.

**05** · _Worklist: high-risk filter · about 11 s_

> The worklist is sorted by urgency, and contrast safety is already checked against every patient's record. Filter to high risk, and three patients are flagged before anyone has opened their order.

**06** · _Open Evander Lindqvist · about 9 s_

> Let's open one. Evander Lindqvist is eighty-two, admitted with a lower GI bleed. His eGFR is twenty-eight, and he takes metformin.

**07** · _Live run · about 9 s_

> I'll run the proposal live. The answers arrive one at a time, in the order a radiologist thinks: the exam, then contrast, then the protocol.

**08** · _Bottom line · about 11 s_

> Seconds later, it's done. The panel leads with the one thing that needs a decision: contrast is high risk. And every quote it relied on was found on its cited page before anything was shown.

**09** · _Reasoning · about 5 s_

> The model's reasoning is one click away if you want it. Otherwise it stays out of the way.

**10** · _Right exam · about 8 s_

> Right exam? ACR rates this CT angiogram eight out of nine for this scenario, so the order stands as written.

**11** · _Contrast safe · about 9 s_

> Contrast safe? This answer doesn't come from a language model at all. It comes from fixed rules taken from the ACR Manual on Contrast Media.

**12** · _Contrast rules and page · about 19 s_

> Three rules fired. Prophylaxis is recommended below an eGFR of thirty. But this is a STAT exam for a possibly life-threatening bleed, so contrast shouldn't be withheld on kidney function alone. And metformin should be held for forty-eight hours. Each rule sits beside its page in the manual, with the sentence highlighted.

**13** · _Which protocol · about 10 s_

> Which protocol? The UW active-bleeder CT angiogram, in the version for patients under two hundred fifty pounds, since he weighs one sixty-seven.

**14** · _Protocol evidence · about 11 s_

> Every setting, from the contrast dose to bolus tracking, links to the manual page it came from. Click one, and the real page opens, with the quoted words highlighted.

**15** · _Scanner setup · about 18 s_

> For the technologist, the same protocol becomes a guided setup, in the order the scanner console asks for it: patient prep, scout, each series, then contrast, injector and reconstructions. It's marked as a draft until a radiologist approves it, and every value still opens its page.

**16** · _Approve · about 15 s_

> The radiologist always makes the call. Because contrast is high risk here, they first confirm they've reviewed that risk. Approving writes the protocol back to the order in FHIR, as a ServiceRequest with a Provenance record, and prints a protocol label.

**17** · _Order entry: patient · about 9 s_

> ProtocolIQ also reaches the ordering clinician earlier, at order entry, through the CDS Hooks standard. Zackary Schultz has acute kidney injury.

**18** · _Order entry: CDS card · about 19 s_

> The clinician orders a non-contrast CT for a suspected pancreatic mass. Before they sign, a card appears: that exam isn't rated for this scenario, the better-rated one needs contrast, and contrast is high risk for this patient. No model is called here, so the card comes back in a fraction of a second.

**19** · _Patient chart · about 8 s_

> The patient chart is read live from FHIR R5: problems, medications, allergies, and the kidney function trend.

**20** · _DICOM viewer · about 10 s_

> Prior imaging comes over DICOMweb and opens in a full DICOM viewer in the browser, with true Hounsfield units, window presets, and scrolling through the stack.

**21** · _Ask ProtocolIQ · about 11 s_

> You can ask about the patient in plain language. Answers come only from the FHIR record and the three sources, cited sentence by sentence, and each number opens the exact passage.

**22** · _Protocol library · about 9 s_

> The protocol library holds all one hundred sixty-seven UW protocols, with a librarian that answers only from the source documents.

**23** · _How it works (Overview diagram) · about 22 s_

> Under the hood, every proposal follows the same path. ProtocolIQ reads the chart and searches for candidate ACR scenarios and protocols. One language-model call picks the scenario and then the protocol, choosing only among the pages it was given. Contrast is fixed rules in between. Then every quote is checked on its page. Anything not found is flagged, never hidden.

**24** · _Card: results · about 17 s_

> Does it pick the right protocol? On our twenty-case development answer key, run live, it chose the expected UW protocol, down to the size version, twenty out of twenty times. Every choice had a verified citation, with a median of about twelve seconds per order.

**25** · _Card: standards · about 8 s_

> And it's built on standards, CDS Hooks, FHIR and DICOMweb, so it plugs into an EHR instead of replacing it.

**26** · _End card · about 7 s_

> ProtocolIQ. Decision support a radiologist can check in one click.
