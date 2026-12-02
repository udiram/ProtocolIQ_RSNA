# Demo video

`ProtocolIQ_demo.mp4` (3 min 40 s, 1080p, captions, no audio) is a walkthrough recorded on the live deployment: who it is
for, worklist triage, a live protocoling run with its evidence, scanner setup, approval to FHIR, the CDS Hooks card at order
entry, the chart and DICOM viewer, the patient chat and the protocol library, then the safeguards, the answer-key result
and the interfaces it speaks. The numbers on its cards are read from the running app (`/api/about`).

To record it again after a change:

```bash
cd demo && npm i playwright-core
node login.mjs      # opens Chrome on the live site: sign in with the team password yourself, the window then closes
node record.mjs     # drives the walkthrough headless and writes frames/ (about 1.2 GB)
ffmpeg -f concat -safe 0 -i frames/frames.txt -vf "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p" -c:v libx264 -preset slow -crf 17 -movflags +faststart ProtocolIQ_demo.mp4
```

The recorder approves one worklist order on camera and undoes it at the end, so the live worklist is left as it was.
Captions and title cards are drawn in the page by `lib.mjs`; the scenes and their wording are in `record.mjs`.
