// Writes SCRIPT.md (the narrator's sheet) from script.json, with the line timings of the scratch read.
import fs from "node:fs";
const { beats } = JSON.parse(fs.readFileSync(new URL("./script.json", import.meta.url)));
let t = {}; try { t = JSON.parse(fs.readFileSync(new URL("./timings.json", import.meta.url))); } catch {}
const words = beats.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
const total = Object.values(t).reduce((a, b) => a + b, 0);
const out = [`# ProtocolIQ demo: voiceover script`, ``,
`${beats.length} lines, ${words} words, about ${Math.round(total / 60 * 2) / 2 || 5} minutes at an easy pace.`, ``,
`## How to record`, ``,
`- One take, top to bottom, in a quiet room. A phone voice memo is fine; hold it 15 to 20 cm from your mouth, slightly to the side.`,
`- **Pause about two seconds between numbered lines.** The editor cuts at those pauses and spaces the lines evenly, so your pace between lines doesn't matter.`,
`- Fluffed a line? Pause, then read the whole numbered line again from its start. The last complete reading is the one used.`,
`- Read the numbers as words, as written. Don't read the line numbers or the scene notes.`,
`- Calm and conversational, a little slower than feels natural. The timings below are only a guide; the video is re-cut to your read.`,
`- Send the file as it comes off the recorder (m4a, wav or mp3).`, ``,
`**Say it like this:** ProtocolIQ = "protocol I-Q" · FHIR = "fire" · SIIM = "sim" · eGFR = "e-G-F-R" · CDS Hooks = "C-D-S hooks" · DICOMweb = "DYE-com web" · UW = "U-W" · STAT = "stat" · ACR = "A-C-R"`, ``,
`## Lines`, ``];
for (const b of beats) out.push(`**${b.id}** · _${b.scene}${t[b.id] ? ` · about ${Math.round(t[b.id])} s` : ""}_`, ``, `> ${b.text}`, ``);
fs.writeFileSync(new URL("./SCRIPT.md", import.meta.url), out.join("\n"));
console.log("SCRIPT.md written");
