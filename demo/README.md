# Demo video

`ProtocolIQ_demo.mp4` (5 min 41 s) is the narrated walkthrough for the judges, recorded on the live deployment: 1080p, a voiceover,
captions burned in under the picture, and the same captions as `ProtocolIQ_demo.srt`. The narration is
[SCRIPT.md](SCRIPT.md), generated from `script.json`, which is the one source for the lines, the recorder's timing and the captions.

```bash
cd demo && npm i playwright-core   # the live site is public: no sign-in needed

# 1. the voice sets the timing
node build.mjs voice 01-intro.m4a 02-clinical-case.m4a 03-handoff-and-order-entry.m4a 04-context-and-close.m4a
#    one file or the four clips in order: transcribed (whisper), each script line matched, pauses evened -> timings.json
#    (no voice yet? `node build.mjs scratch` uses a macOS text-to-speech stand-in instead)

# 2. record the walkthrough to that timing (headless, about 6 minutes, writes frames/)
node record.mjs                   # DRY=1 FAST=1 node record.mjs checks every step without recording

# 3. picture + voice + captions
node build.mjs video voice        # -> ProtocolIQ_demo.mp4 and ProtocolIQ_demo.srt (scratch: work/scratch/)
node script-md.mjs                # refresh SCRIPT.md after editing script.json
node build.mjs cut 01,02,06,07,08,11,15,16,17,18,24,26 ProtocolIQ_Demo_Submission   # the short cut (whole lines) -> work/voice/

# fixing part of a take without re-recording all of it
node patch-cards.mjs              # re-render the closing cards (lines 25-26, e.g. after the site URL changes) into frames/
UNTIL=05 FRAMES=work/frames-open node record.mjs && SKIP=0 node splice.mjs   # re-take lines 01-05 and splice them in
```

Recording the voiceover: four clips (lines 01-05, 06-12, 13-18, 19-26, see SCRIPT.md), about two seconds of silence between numbered lines. Reread a fluffed line from its start;
the last complete reading is the one used. The recorder approves one worklist order on camera and undoes the approval at the end,
so the live worklist is left as it was.

Waits that play faster than real time (the live proposal run, image loading, the two assistants) are labelled "Sped up while waiting" on screen; speech is never sped up.
