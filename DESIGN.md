---
name: ProtocolIQ in Cedar EHR
description: CT protocoling plugin inside a demo EHR. Every decision reads like a dispensing label.
colors:
  ground: "#e3e9ed"
  panel: "#f3f6f7"
  sheet: "#ffffff"
  sunk: "#eaeff2"
  hover: "#e9eef1"
  ink: "#0b141b"
  ink-2: "#2f3c47"
  mute: "#56636e"
  rule: "#d3dbe0"
  rule-strong: "#a9b5be"
  shell: "#0f3d36"
  shell-2: "#17514a"
  shell-ink: "#f1f7f4"
  shell-mute: "#a7c6bd"
  guest: "#1b2fcb"
  guest-strong: "#1423a3"
  guest-soft: "#eceefd"
  guest-ink: "#ffffff"
  ok: "#136c3c"
  warn: "#f2b400"
  warn-ink: "#6f4b00"
  risk: "#c41a28"
  hl: "#ffe45c"
typography:
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "1.375rem"
    fontWeight: 800
    lineHeight: "1.7rem"
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: "1.4rem"
    letterSpacing: "-0.01em"
  ui:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
    letterSpacing: "normal"
    fontFeature: "'tnum'"
  meta:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: "1rem"
    letterSpacing: "normal"
    fontFeature: "'tnum'"
  caps:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 750
    lineHeight: "1rem"
    letterSpacing: "0.045em"
    fontVariation: "'wdth' 76"
  tall:
    fontFamily: "Archivo, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontWeight: 800
    letterSpacing: "0.02em"
  code:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.92em"
rounded:
  sticker: "2px"
  ctl: "4px"
  box: "4px"
spacing:
  unit: "4px"
  row: "10px"
  gutter: "16px"
  gutter-wide: "20px"
  block: "20px"
components:
  button-primary:
    backgroundColor: "{colors.guest}"
    textColor: "{colors.guest-ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.ctl}"
    height: "36px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.guest-strong}"
  button-primary-lg:
    backgroundColor: "{colors.guest}"
    textColor: "{colors.guest-ink}"
    rounded: "{rounded.ctl}"
    height: "44px"
    padding: "0 20px"
  button-solid:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.ctl}"
    height: "36px"
    padding: "0 14px"
  button-solid-hover:
    backgroundColor: "{colors.ink-2}"
  button-outline:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.ctl}"
    height: "36px"
    padding: "0 14px"
  button-outline-hover:
    backgroundColor: "{colors.panel}"
  button-ghost:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.ctl}"
    height: "32px"
    padding: "0 12px"
  button-ghost-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.ink}"
  icon-button:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.ctl}"
    size: "32px"
  flag-risk:
    backgroundColor: "{colors.risk}"
    textColor: "{colors.sheet}"
    typography: "{typography.caps}"
    rounded: "{rounded.sticker}"
    height: "18px"
    padding: "0 6px"
  flag-warn:
    backgroundColor: "{colors.warn}"
    textColor: "{colors.ink}"
    typography: "{typography.caps}"
    rounded: "{rounded.sticker}"
    height: "18px"
    padding: "0 6px"
  flag-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    typography: "{typography.caps}"
    rounded: "{rounded.sticker}"
    height: "18px"
    padding: "0 6px"
  flag-ok:
    backgroundColor: "{colors.ok}"
    textColor: "{colors.sheet}"
    typography: "{typography.caps}"
    rounded: "{rounded.sticker}"
    height: "18px"
    padding: "0 6px"
  flag-guest:
    backgroundColor: "{colors.guest}"
    textColor: "{colors.guest-ink}"
    typography: "{typography.caps}"
    rounded: "{rounded.sticker}"
    height: "18px"
    padding: "0 6px"
  tag:
    textColor: "{colors.ink-2}"
    typography: "{typography.meta}"
    rounded: "{rounded.sticker}"
    height: "20px"
    padding: "0 6px"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.ctl}"
    height: "36px"
    padding: "0 12px"
  card:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.box}"
  host-bar:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-ink}"
    typography: "{typography.ui}"
    height: "48px"
  host-search:
    backgroundColor: "{colors.shell-2}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.ctl}"
    height: "32px"
    width: "260px"
  label-head:
    textColor: "{colors.ink}"
    typography: "{typography.caps}"
    padding: "0 0 4px"
  protocol-label:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    width: "640px"
  protocol-label-head:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    typography: "{typography.caps}"
    padding: "4px 12px"
---

# Design System: ProtocolIQ in Cedar EHR

## Overview

**Creative North Star: "The Dispensing Label"**

A protocol is dispensed to a patient, so each decision is set like a medication label. Text is black on white. Nothing is faint. Rank comes from weight, width and rules, not from size or colour. The app is a working tool for a radiologist clearing a CT worklist, so screens are dense and columns hold still.

Two parties share every screen and each has one colour. Cedar EHR is the host and wears evergreen in its top bar. ProtocolIQ is the guest and wears ultramarine, on white label stock that lifts slightly off a cool grey bench. Red and yellow are stickers: solid, small, in capitals, and present only where a clinician must look.

The DICOM viewer (`web/src/viewer/Viewer.tsx`) is outside this system. It stays dark (near-black ground, white text at reduced opacity, larger radii) because images are read on black. None of its values are tokens and none should be copied to other screens.

**Key Characteristics:**
- White sheets on a grey bench, divided by 1px rules.
- One typeface, Archivo, in two widths: normal for text, narrowed capitals for label heads and stickers.
- Two text sizes on working screens (12px and 14px). A third (17px) for the answer line and the patient's name. A fourth (22px) for a page's own heading.
- Square corners: 4px on controls and sheets, 2px on stickers, 0 on a printed label.
- 2px ink rules open every list and sit under every label head.
- Status is a sticker beside the value. Numbers stay in ink.
- Tall-man capitals on WITH, WITHOUT and ANGIO in every exam name.
- Motion is short and functional: screens fade in, list rows arrive in order, buttons answer a press. The authored moments are the printed approval label and, on the Overview page, the two diagrams. While ProtocolIQ is drafting, a thinking orb (`thinking-orbs`) and a line of light along the verdict (`border-beam`) show it is working. All motion stops under `prefers-reduced-motion`.

## Colors

A cool grey-blue neutral range carries almost everything. Evergreen belongs to the host, ultramarine to the guest, and three status colours appear only as small solid marks.

### Primary
- **Guest Ultramarine** (`guest`, #1b2fcb): ProtocolIQ only. The primary button, the ProtocolIQ wordmark and logo, verified-citation links, the "Pick" sticker, the live-run dot and cursor, and focus rings inside the `.guest` scope.
- **Guest Ultramarine, pressed** (`guest-strong`, #1423a3): hover and active state of the primary button and citation chips.
- **Guest Wash** (`guest-soft`, #eceefd): the row ProtocolIQ recommends in a rating list, the chosen option in the edit sheet, hover on the outlined ProtocolIQ button.
- **Guest Ink** (`guest-ink`, #ffffff): text on ultramarine.

### Secondary
- **Cedar Evergreen** (`shell`, #0f3d36): the host bar. Also the browser theme colour.
- **Cedar Evergreen, raised** (`shell-2`, #17514a): the patient search field inside the host bar.
- **Shell Ink** (`shell-ink`, #f1f7f4): text and the current-page underline on the host bar.
- **Shell Mute** (`shell-mute`, #a7c6bd): inactive nav items, counts and status text on the host bar.

### Tertiary
- **Sticker Red** (`risk`, #c41a28): high-risk stickers with white text. Also the 30 threshold line on the eGFR chart and filled cells for ratings 1 to 3.
- **Sticker Yellow** (`warn`, #f2b400): needs-attention stickers with ink text. Also filled cells for ratings 4 to 6.
- **Yellow Ink** (`warn-ink`, #6f4b00): the 45 threshold line on the eGFR chart, where sticker yellow would be too pale on white.
- **Cleared Green** (`ok`, #136c3c): the "Protocoled" sticker, the tick and word for a clear result, and filled cells for ratings 7 to 9.
- **Highlighter** (`hl`, #ffe45c): the quoted words on a cited page, and nothing else.

### Neutral
- **Bench** (`ground`, #e3e9ed): the page behind every sheet.
- **Panel** (`panel`, #f3f6f7): the worklist rail, the patient strip, table heads, quiet inset boxes, hover on outlined buttons.
- **Label Stock** (`sheet`, #ffffff): cards, the ProtocolIQ panel, dialogs, inputs.
- **Sunk** (`sunk`, #eaeff2): the docked cited-page pane beside the evidence, and the skeleton loader.
- **Hover** (`hover`, #e9eef1): hover on rows, ghost buttons and icon buttons.
- **Ink** (`ink`, #0b141b): text, 2px rules, selected frames, the STAT sticker, the solid button, the header of a printed label.
- **Ink 2** (`ink-2`, #2f3c47): secondary text and supporting sentences.
- **Mute** (`mute`, #56636e): field labels, meta lines, placeholders. This is the lightest text colour allowed.
- **Rule** (`rule`, #d3dbe0): 1px dividers and card borders. Also the empty cells of a rating strip.
- **Rule Strong** (`rule-strong`, #a9b5be): borders of inputs, outlined buttons, tags and the ProtocolIQ panel; chart axes; scrollbars.

### Named Rules
**The Guest Rule.** Ultramarine marks ProtocolIQ and nothing else. Host chrome (worklist, chart, patient list) is ink on white. Wrap any ProtocolIQ surface in `.guest` so focus rings, carets and form accents turn ultramarine; outside it they are ink.

**The Sticker Rule.** Red and yellow are solid stickers with a word on them. They are never a tint, a border, a background wash or a text colour. A value that crosses a threshold stays in ink and gets a sticker beside it. The two other places status colour is filled solid are the cells of the nine-cell rating strip and the dashed threshold lines on the eGFR chart.

**The Clear Is Quiet Rule.** A result that needs no attention is a green tick and its word, with no sticker. Missing or neutral values are plain mute text.

## Typography

**Display Font:** Archivo (variable: width 62 to 125, weight 100 to 900), with ui-sans-serif, system-ui fallback
**Body Font:** Archivo, same file
**Label/Mono Font:** ui-monospace, SF Mono, Menlo, Consolas, for identifiers only

**Character:** One grotesque does everything. Hierarchy comes from weight (400 to 800) and from narrowing the same face to 76% width in capitals. Figures are tabular everywhere so columns of numbers align.

### Hierarchy
- **Title** (800, 1.375rem / 22px, line-height 1.7rem, tracking -0.02em): a page's own heading. Worklist, Patients, Protocol library, the patient's name on a chart, section heads on the Overview page.
- **Lead** (700 to 800, 1.0625rem / 17px, line-height 1.4rem, tracking -0.01em): the answer line under each label head, the patient's name in the order strip and on a printed label, the open exam name in the ProtocolIQ header, a headline lab value.
- **UI** (400 to 700, 0.875rem / 14px, line-height 1.25rem): the default. Body text, table cells, buttons, tabs, inputs. Semibold (600) for values, bold (700) for names and unread rows.
- **Meta** (400 to 600, 0.75rem / 12px, line-height 1rem): field labels (sentence case, 600, mute), source names, counts, page references, table heads.
- **Caps** (750, 12px, width 76%, tracking 0.045em, uppercase): label heads and stickers. The `.caps` class.
- **Tall** (800, tracking 0.02em, uppercase, inherits size): the words in an exam name that change what is done. The `.tall` class.
- **Code** (monospace, 0.92em of its parent): FHIR ids, MRNs, model ids, URLs, keyboard keys. The `.code` class.

### Named Rules
**The Two Sizes Rule.** Working screens use meta (12px) and ui (14px). Lead is reserved for the answer line and the patient's name. Title is reserved for a page's heading. If something needs more rank, give it weight, capitals or a rule, not a new size.

**The Label Head Rule.** A label head is narrowed capitals at 12px with a 2px ink rule beneath it. It names the field directly below: the question an answer responds to ("Right exam?"), or a console collection. It is a field head, not a decoration: do not set one above a page heading as a kicker.

**The Tall-Man Rule.** Every exam and protocol name goes through `ExamName` (`web/src/exam.tsx`). WITH, WITHOUT and ANGIO (also CTA) are set in tall-man capitals at weight 800; the rest of the name is sentence case; "and" between WITH and WITHOUT stays lowercase at medium weight. The original order string is kept as the tooltip.

**The Text-Face Numbers Rule.** Clinical numbers (eGFR, weight, seconds, ratings) stay in Archivo with tabular figures. Monospace is for identifiers, codes and URLs only.

## Layout

The app is a fixed-height shell: a 48px evergreen host bar, then one scrolling region on the bench. Spacing follows a 4px unit. Panels use 16px side gutters, 20px from 640px up. List and table rows have 10px vertical padding. Evidence blocks are 20px apart. Controls are 32, 36 or 44px high.

Index pages sit in a centred column: 1360px for the worklist table, 1320px for the chart, 1100px for the patient list, 1040px for the Overview page (which is a white sheet edge to edge). Table columns have fixed widths so they do not move as rows load or change.

Opening an order splits the worklist. The list stays at the left as a 340px rail on the panel colour (380px from 1440px up). To its right is a patient strip, then the ProtocolIQ sheet inset 12px from the bench with its top corners rounded.

The ProtocolIQ panel lays itself out by its own width, not the window's. At any width it reads top to bottom: a verdict line, the three answers as rows with the chosen answer's evidence under its own row, and the approve bar. At 860px or wider each row is one line across (question, answer, source) and the evidence sits beside its cited page (1fr to 0.86fr, the page on the sunk colour). Under 860px the question and source share a line above the answer, and cited pages open in a 560px drawer from the right. In the worklist the sheet is only as tall as its content, so a clean proposal is a short label on the bench; it grows to the full height and scrolls once evidence is open. Beside a chart the panel docks at min(560px, 46vw).

The approve bar is pinned to the bottom of the panel under a 2px ink rule, with the primary action at the left.

Responsive changes: under 1024px the worklist rail is hidden and a back button appears; the docked panel becomes an overlay over a 45% ink scrim. Under 640px tables become stacked rows and dialogs rise from the bottom edge. The chart's summary grid goes to two columns when its own container reaches 56rem.

## Elevation & Depth

Depth is mostly tonal: white sheets on a grey bench, each edged with a 1px rule. Ordinary cards have no shadow. Shadow is kept for two cases: the guest's sheet lifting off the host's page, and things that sit above the page.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 1px 2px rgb(11 20 27 / 0.08), 0 10px 28px -14px rgb(11 20 27 / 0.35)`): the ProtocolIQ panel, the sign-in form, the rendered PDF page inside the source view.
- **Pop** (`box-shadow: 0 2px 6px rgb(11 20 27 / 0.1), 0 24px 60px -20px rgb(11 20 27 / 0.45)`): dialogs, drawers, the patient search menu, the docked panel when it overlays the page under 1024px.
- **Selected frame** (`box-shadow: inset 0 0 0 2px #0b141b`): the open order in a list. An inset ink frame, not a raised one.
- **Focus halo** (`box-shadow: 0 0 0 3px` of the focus colour at 20%): a focused input, together with a border in the focus colour.

### Named Rules
**The Bench Rule.** A card on the bench is flat with a 1px rule. Only ProtocolIQ's sheet and overlays cast a shadow. Cards are never nested inside cards.

**The Ink Selection Rule.** Selection is drawn in ink, not in colour: a 2px ink underline on the current tab, a 3px underline on the current host nav item and under the selected answer, an inset 2px ink frame around the open row, an ink fill on the active filter segment.

## Shapes

Corners are square. Controls and sheets use a 4px radius. Stickers, tags, keyboard keys and the page image use 2px. A printed protocol label, the order-entry advice card and the Overview's three-source table have no radius and a 2px ink border, like a label cut from a roll. Full circles are used only for dots: the live indicator, a progress bullet, a marker on the phase timeline.

Lines do the structural work. A 1px rule (`rule`) separates rows and edges cards. A 2px ink rule opens every list, table of settings and option group, and sits under every label head. Links are underlined with a 3px offset; quiet links use a `rule-strong` underline that turns ink on hover.

Icons are lucide line icons at 14 or 16px. Ticks use a stroke width of 3. There are no gradients and no blurred backgrounds.

## Components

### Buttons
- **Shape:** square corners (4px), semibold 14px text, 8px gap to an optional 16px icon. Heights 32px (sm), 36px (md), 44px (lg).
- **Primary:** ultramarine fill, white text. One per view: Approve protocol, Next order, Sign in. Hover and active go to `guest-strong`.
- **Solid:** ink fill, white text, hover `ink-2`. For a host action that needs weight without borrowing the guest's colour.
- **Outline (default):** white fill, `rule-strong` border, ink text. Hover turns the border ink and the fill `panel`. The `danger` variant renders the same as outline: destructive actions carry no red and are set apart by position.
- **Ghost:** no border, `ink-2` text, hover `hover` fill and ink text. Re-run live, Undo approval.
- **Icon button:** 32px square, same hover as ghost, always with an aria-label and title.
- **States:** colour and border transition over 150ms. Disabled is 45% opacity. Loading swaps the icon for a spinner.
- **ProtocolIQ button:** the guest's entry point inside host screens. 32px high, ultramarine border and text on white with the ring mark; filled ultramarine when its panel is open.

### Stickers and status
- **Flag:** a solid sticker. 18px high (22px at md), 2px corners, narrowed capitals at 12px. Tones: `risk` (red, white text), `warn` (yellow, ink text), `ink` (STAT, Ordered), `ok` (Protocoled), `guest` (Pick).
- **Status:** the rule for a table cell or fact line. Risk and warn render a Flag. Clear renders a green tick and semibold green word. Anything else is mute text.
- **Tag:** a quiet outlined fact. 20px high, 2px corners, `rule-strong` border, medium 12px `ink-2` text. Neutral facts only: a non-stat priority, a matched protocol, an allergy that does not affect contrast.

### Cards / Containers
- **Card:** white, 4px corners, 1px `rule` border, no shadow. A titled card has a bold 14px head over a 1px rule and 16px padding.
- **Sheet (dialog):** white with the pop shadow over a 45% ink scrim. Centred at 600px wide, or a 560px right-hand drawer. Head is bold 14px with a close icon button; the footer sits over a 1px rule. Under 640px it rises from the bottom edge.
- **Empty state:** centred, at most 46 characters wide, a bold 14px line and one mute sentence.

### Inputs / Fields
- **Style:** white, 4px corners, `rule-strong` border, 14px ink text, mute placeholder. 36px high; 44px on the sign-in form. Hover darkens the border to `ink-2`.
- **Focus:** border in the focus colour plus a 3px halo at 20%. Ink in the host, ultramarine inside `.guest`.
- **Field label:** 12px semibold mute, sentence case, above or beside its value.
- **Host search:** inside the host bar, a `shell-2` field with `shell-ink` text and no visible border until hover or focus.
- **Segmented filter:** joined 32px segments in one `rule-strong` border; the active one is ink with white text; each carries its count.

### Navigation
- **Host bar:** 48px evergreen bar with the Cedar mark, four nav items in 14px, patient search, connection status and the signed-in user. The current item is bold `shell-ink` with a 3px underline; the rest are `shell-mute`.
- **Tabs:** 40px high, 20px apart, 14px text. The current tab is bold ink with a 2px ink underline; others are medium mute. Counts follow the label in medium weight.

### The verdict line
The first line of a proposal, in the title size and extrabold: "Nothing flagged on this order", or the things to check before approving ("One thing to check: contrast is high risk"). While the proposal is being made it shows the current step and the seconds elapsed beside a pulsing ultramarine dot. To its right, quietly: a "Reasoning" toggle that opens the model's explanation and how the run went, the count of quotes verified, and an icon button to re-run. The reasoning is closed by default.

### The three answers
Three rows under one 2px ink rule, separated by 1px rules. Each row has the question in caps, then an optional sticker or a green tick, the answer in lead bold, and one short reason in 14px `ink-2`; at the right, the source it rests on in 12px mute with a chevron. A running answer shows an ultramarine spinner and mute medium text. A row is a button: choosing it opens its evidence directly beneath that row, and the row and its evidence are boxed together in 2px ink (the same selection as the open order in the worklist), so the open answer reads as one taller card and the rows after it move down. Only a flagged answer is opened automatically, the most serious first; a clean proposal shows no evidence until asked.

### Evidence lists
Rating rows, fired rules, scan phases and technique settings share one form: a 2px ink rule on top, then rows separated by 1px rules. The row ProtocolIQ picked sits on `guest-soft` with a "Pick" sticker; the ordered exam gets an ink "Ordered" sticker. In the rule list the severity is a word in caps at the left of each row, in ink (mute for a note).

### Rating strip
ACR's 1 to 9 rating as nine cells, each 5px by 14px with a 1px gap, followed by the number in extrabold ink. Cells up to the rating are filled green (7 to 9), yellow (4 to 6) or red (1 to 3); the rest are `rule`. An unrated row shows a dash.

### Citation chip and source view
A citation reads as a link: 12px semibold with an underline at 30% that fills in on hover. A verified citation is ultramarine with a badge-check icon. An unverified one is ink with a warning icon and a red "Check" sticker. The source view shows the real page image (2px corners, lift shadow) with the quote highlighted, the quote again under a "Quoted" label, and a link to the original.

### Phase timeline
A 1px `rule-strong` axis with ticks every 30 seconds. The injection is an ultramarine bar from zero. Each scan phase is an ink tab with its delay in bold white, a 2px ink stem and a ringed dot on the axis.

### Printed protocol label
Replaces the approve bar once an order is approved. White, square corners, 2px ink border, at most 640px wide. An ink header strip carries "Protocol approved" in caps with a tick, and the time and approver at the right. Below it: the patient's name in lead extrabold over a 1px rule, then a two-column list (mute 12px keys, semibold values) for exam, protocol, contrast, note and record. It enters with the `print` motion: revealed top to bottom by a clip over 420ms on `cubic-bezier(0.22, 1, 0.36, 1)`. This is the only authored motion. Everything else is a short functional transition (fade 180ms, drawer 220ms, sheet 240ms), and all of it collapses under `prefers-reduced-motion`.

## Do's and Don'ts

### Do:
- **Do** set every exam and protocol name with `ExamName` so WITH, WITHOUT and ANGIO are in tall-man capitals.
- **Do** put a sticker beside a value that crosses a threshold and leave the value in ink.
- **Do** wrap every ProtocolIQ surface in `.guest` and keep host screens free of ultramarine, apart from the ProtocolIQ button that opens the plugin.
- **Do** open every list, option group and settings table with a 2px ink rule and separate rows with 1px `rule`.
- **Do** keep working screens on 12px and 14px, and reach for weight, caps or a rule before a larger size.
- **Do** show selection in ink: an underline, an inset frame or an ink fill.
- **Do** keep text at `mute` (#56636e) or darker.
- **Do** keep clinical numbers in Archivo with tabular figures; use `.code` for identifiers and URLs.
- **Do** keep table columns at fixed widths so rows do not shift.
- **Do** let a ProtocolIQ panel choose its layout from its own width (860px), so it works both full and docked.

### Don't:
- **Don't** colour a number or word red or yellow, and don't use tinted status backgrounds, tinted pills or coloured side borders.
- **Don't** use green, yellow or red for anything that is not clinical status.
- **Don't** use ultramarine for host chrome or for decoration.
- **Don't** nest a card inside a card, or add a shadow to a card on the bench.
- **Don't** round anything past 4px except a dot.
- **Don't** add gradients, blurred backgrounds or a second typeface.
- **Don't** set a label head above a page heading as a kicker; it heads a field and nothing else.
- **Don't** add motion that loops on a working screen, apart from the orb and line shown while a proposal is being drafted. Looping diagram motion belongs to the Overview page only.
- **Don't** copy the DICOM viewer's dark palette, sizes or radii onto any other screen.
