// Overview: what ProtocolIQ is for and why it holds up, told in the order a reader asks. The problem and where
// ProtocolIQ sits in the CT workflow, who uses it, how a proposal is made, how it connects to hospital systems,
// what it was tested on, how it keeps the radiologist in charge, and its limits.
// Counts are read from the running app. Motion is described in index.css and stops under reduced motion.
import { BorderBeam } from "border-beam";
import { ArrowRight, Check, Copy, Play } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { api, type AboutInfo } from "./api";
import { PIQLogo } from "./plugin/Plugin";
import { cx } from "./ui";
import { WalkthroughPreview } from "./Walkthrough";

type Mode = "fits" | "today";

/* ---------------------------------------------------------------- shared pieces */

function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-14">
      <h2 className="border-t-[1.5px] border-ink pt-4 text-title font-extrabold tracking-[-0.02em] [text-wrap:balance]">{title}</h2>
      {lead && <p className="mt-1.5 max-w-[74ch] text-[15px] leading-[1.5] text-ink-2">{lead}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** A small label over a rule, naming the list beneath it. */
function Head({ children }: { children: ReactNode }) {
  return <h3 className="caps mb-3 mt-8 border-b border-rule pb-1.5 text-meta text-mute">{children}</h3>;
}

function Items({ children }: { children: ReactNode }) {
  return <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[220px_minmax(0,1fr)] sm:gap-y-3.5">{children}</dl>;
}

function Item({ term, sub, children }: { term: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <>
      <dt><div className="font-bold">{term}</div>{sub && <div className="text-meta text-mute">{sub}</div>}</dt>
      <dd className="mb-3 min-w-0 max-w-[76ch] text-ink-2 sm:mb-0">{children}</dd>
    </>
  );
}

const LAYER = "col-start-1 row-start-1 min-w-0 transition-[opacity,visibility,transform] duration-300 ease-out";
const OFF = "invisible translate-y-1 opacity-0 pointer-events-none select-none";

/** Both views of a line live in the same grid cell, so switching views never moves the layout: they cross-fade. */
function Swap({ mode, fits, today, className }: { mode: Mode; fits: ReactNode; today: ReactNode; className?: string }) {
  return (
    <div className={cx("grid", className)}>
      <div className={cx(LAYER, mode !== "fits" && OFF)} aria-hidden={mode !== "fits"}>{fits}</div>
      <div className={cx(LAYER, mode !== "today" && OFF)} aria-hidden={mode !== "today"}>{today}</div>
    </div>
  );
}

const COLS = "grid grid-cols-1 gap-y-2 sm:grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)_28px_minmax(0,1fr)] sm:gap-y-0";
const spacer = <div className="hidden sm:block" />;

function Stage({ step, who, body, foot, border = "border-ink" }: { step: string; who: string; body: ReactNode; foot: ReactNode; border?: string }) {
  return (
    <div className={cx("flex min-w-0 flex-col justify-between border-[1.5px] bg-panel px-3.5 py-3 transition-colors duration-150", border)}>
      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="caps text-meta">{step}</span><span className="whitespace-nowrap text-meta text-mute">{who}</span>
        </div>
        <div className="text-[13px] leading-[1.45]">{body}</div>
      </div>
      <div className="mt-2.5 border-t border-rule pt-2 text-meta text-mute">{foot}</div>
    </div>
  );
}

const next = (
  <div className="hidden items-center justify-center sm:flex" aria-hidden>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M3 10H16M16 10L11.5 5.5M16 10L11.5 14.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </div>
);
const up = <svg width="14" height="18" viewBox="0 0 14 18" fill="none" aria-hidden><path d="M7 17V3M7 3L3 7M7 3L11 7" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const both = <svg width="14" height="20" viewBox="0 0 14 20" fill="none" aria-hidden><path d="M7 2V18M7 2L3.5 5.5M7 2L10.5 5.5M7 18L3.5 14.5M7 18L10.5 14.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;

function Cell({ title, children }: { title: string; children: ReactNode }) {
  return (<div className="min-w-0 px-3.5 pb-3.5 pt-1"><h3 className="mb-1 font-bold">{title}</h3><p className="text-[13px] leading-[1.45]">{children}</p></div>);
}

/* ---------------------------------------------------------------- workflow diagram */

function Workflow() {
  const [mode, setMode] = useState<Mode>("fits");
  const tab = (m: Mode, label: string) => (
    <button type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
      className={cx("cursor-pointer px-3 py-1.5 text-[13px] font-semibold transition-colors duration-150", mode === m ? "bg-ink text-white" : "bg-sheet text-ink hover:bg-panel")}>{label}</button>
  );
  return (
    <div id="workflow" role="group" aria-label="CT protocoling workflow" className="mt-5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="caps text-meta text-mute">Clinical CT workflow</div>
        <div className="inline-flex border-[1.5px] border-ink" role="group" aria-label="Compare workflow view">
          {tab("fits", "With ProtocolIQ")}{tab("today", "Today's Bottlenecks")}
        </div>
      </div>

      {/* the three steps and the people who own them */}
      <div className={COLS}>
        <Stage step="1. Order entry" who="Clinician"
          body={<Swap mode={mode}
            fits="Selects CT order and indication; receives optional CDS Hooks 2.0 rating and contrast risk cards."
            today="Generic EHR order and indication (with optional CDS appropriateness check)." />}
          foot="One generic order (e.g., CT Abd/Pelvis w/ IV) can map to multiple scanner protocols" />
        {next}
        <Stage step="2. Protocoling" who="Radiologist" border={mode === "fits" ? "border-guest" : "border-warn-ink"}
          body={<Swap mode={mode}
            fits="Reviews draft proposal, cited evidence, and safety flags; edits if needed and signs off."
            today="Manually hunts across EHR, PACS, ACR guidelines, and site protocol manual (or standing rules for routine cases)." />}
          foot={<Swap mode={mode}
            fits={<span className="font-semibold text-guest">Human-in-the-loop sign-off gate</span>}
            today={<span className="font-semibold text-warn-ink">Interrupts reading; easy to miss subtle safety rules</span>} />} />
        {next}
        <Stage step="3. Scan execution" who="CT tech"
          body="Confirms prep and sizing, loads protocol and injector settings, acquires and reformats."
          foot={<Swap mode={mode} fits="Receives approved setup sheet (no direct scanner push)" today="Must verify manual pages or call the reading room" />} />
      </div>

      {/* the two lower panels share one grid cell, so the page does not move when the view changes */}
      <div className="grid">
        <div className={cx(LAYER, "flex flex-col", mode !== "fits" && OFF)} aria-hidden={mode !== "fits"}>
          <div className={cx(COLS, "my-2 hidden sm:grid")}>
            <div className="flex items-center justify-center gap-1.5 text-center text-meta font-semibold text-guest">{both}<span>CDS Hooks 2.0 · ACR &amp; contrast flags</span></div>
            {spacer}
            <div className="flex items-center justify-center gap-1.5 text-center text-meta font-semibold text-guest">{up}<span>Draft proposal + citations</span></div>
            {spacer}
            <div className="flex items-center justify-center gap-1.5 text-center text-meta font-semibold text-ok">{up}<span>Approved setup sheet</span></div>
          </div>

          <BorderBeam size="md" theme="dark" colorVariant="ocean" strength={0.75} borderRadius={0} active={mode === "fits"} className="mt-3 !flex flex-1 flex-col sm:mt-0">
          <div className="flex flex-1 flex-col justify-between bg-ink text-white">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 px-3.5 pb-2 pt-3">
                <span className="caps text-[13px]">ProtocolIQ Assist Layer (Order Entry → Protocoling → Scanner Setup)</span>
                <span className="text-[13px] text-rule">Site- &amp; vendor-agnostic · Demo catalog: UW/GE CT protocol</span>
              </div>
              <div className={cx(COLS, "[&_p]:text-white/90")}>
                <Cell title="A. Order-Entry CDS &amp; Context">
                  <strong>CDS Hooks 2.0:</strong> ACR rating &amp; contrast flags at order entry (mock EHR in demo). <strong>FHIR + DICOMweb:</strong> labs (+ age), allergies, meds, weight &amp; priors.
                </Cell>
                {spacer}
                <Cell title="B. Guideline &amp; Safety Check">
                  Fixed contrast-safety rules (CKD/dialysis, contrast vs. non-contrast allergies, metformin) + ACR &amp; manual lookup with page-verified quotes for sign-off.
                </Cell>
                {spacer}
                <Cell title="C. Institutional Protocol Match">
                  Matches a pluggable site protocol catalog (indication, weight/GSI, combined orders) and drafts a contrast-gated tech setup sheet.
                </Cell>
              </div>
            </div>
            <div className="border-t border-white/20 px-3.5 pb-3 pt-2.5 text-meta text-rule">
              Built on CDS Hooks 2.0, FHIR, DICOMweb, the ACR Appropriateness Criteria, the ACR Manual on Contrast Media, and any institution's CT protocol catalog (UW/GE CT protocols loaded here as an example).
            </div>
          </div>
          </BorderBeam>
        </div>

        <div className={cx(LAYER, "flex flex-col", mode !== "today" && OFF)} aria-hidden={mode !== "today"}>
          <div className="mt-3 flex flex-1 flex-col justify-between border-[1.5px] border-warn-ink bg-sheet">
            <div>
              <div className="px-3.5 pb-2 pt-3"><span className="caps text-[13px] text-warn-ink">Why Today's Manual Workflow Breaks Down</span></div>
              <div className={cx(COLS, "[&_p]:text-mute")}>
                <Cell title="Generic EHR Orders">Order-entry CDS checks exam appropriateness, not scanner phases, weight cutoffs, or combined exams.</Cell>
                {spacer}
                <Cell title="Manual Chart Biopsy">Radiologists interrupt reading to check labs, lab age, dialysis, allergies, meds, priors, ACR rules, and a 1,000+ page manual.</Cell>
                {spacer}
                <Cell title="Handoff Friction">Unclear contrast, weight, or prep instructions delay the scanner table, trigger reading-room calls, or risk repeat scans.</Cell>
              </div>
            </div>
            <div className="border-t border-rule px-3.5 pb-3 pt-2.5 text-meta text-mute">
              Today's workflow requires manual cross-checking across disconnected EHR records, PACS priors, ACR guidelines, and institutional protocol manuals.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- system integration diagram */

function Integration() {
  const cap = "fill-ink text-[13px] font-bold tracking-[0.4px]";
  const capw = "fill-white font-bold tracking-[0.4px]";
  const itemw = "fill-white text-[14px] font-bold";
  const sub = "fill-rule text-[12px]";
  const does = "fill-ink text-[14px]";
  const lab = "fill-ink text-[13px] font-bold";
  const small = "fill-ink text-[12px]";
  const note = "fill-mute text-[12px]";
  const note13 = "fill-mute text-[13px]";
  const src = "fill-ink text-[14px] font-bold";
  const line = "fill-none stroke-ink [stroke-width:1.5]";
  const person = "fill-panel stroke-ink [stroke-width:1.5]";
  const srv = "fill-sheet stroke-ink [stroke-width:1.5]";
  const doc = "fill-panel stroke-rule-strong";
  const arrow = "url(#int-arrow)";
  const flow = "flow fill-none stroke-guest [stroke-width:2]";
  return (
    <div className="reveal scroll-thin w-full overflow-x-auto">
      <svg viewBox="0 0 1200 592" className="block h-auto w-full min-w-[680px]" role="img"
        aria-label="ProtocolIQ system integration: EHR, FHIR, DICOMweb, source documents and the AI agent">
        <defs>
          <marker id="int-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" className="fill-ink" />
          </marker>
        </defs>

        <rect x="0" y="0" width="1200" height="592" className="fill-sheet" />
        <rect x="0.75" y="0.75" width="1198.5" height="590.5" className={line} />
        <rect x="0" y="0" width="1200" height="40" className="fill-ink" />
        <text x="24" y="26" className={cx(capw, "text-[14px]")}>PROTOCOLIQ SYSTEM INTEGRATION</text>

        {/* AI agent */}
        <rect x="500" y="56" width="220" height="56" className="fill-guest" />
        <text x="610" y="80" textAnchor="middle" className={cx(capw, "text-[13px]")}>AI AGENT</text>
        <text x="610" y="99" textAnchor="middle" className={sub}>one structured model call</text>
        <line x1="610" y1="116" x2="610" y2="146" className={line} markerStart={arrow} markerEnd={arrow} />
        <line x1="610" y1="116" x2="610" y2="146" className={flow} />
        <text x="736" y="89" className={note13}>Recommends the exam and protocol from retrieved source pages.</text>

        {/* ProtocolIQ */}
        <rect x="460" y="150" width="300" height="270" className="fill-ink" />
        <text x="480" y="180" className={cx(capw, "text-[14px]")}>PROTOCOLIQ</text>
        <text x="480" y="220" className={itemw}>CDS service</text>
        <text x="480" y="238" className={sub}>decision support at order entry</text>
        <text x="480" y="270" className={itemw}>Protocoling worklist</text>
        <text x="480" y="288" className={sub}>cited draft protocol for each order</text>
        <text x="480" y="320" className={itemw}>Scanner setup and protocol library</text>
        <text x="480" y="338" className={sub}>step-by-step setup, linked to the manual</text>
        <text x="480" y="370" className={itemw}>Prior-study viewer</text>
        <text x="480" y="388" className={sub}>prior images with their reports</text>

        {/* EHR */}
        <rect x="40" y="190" width="240" height="190" className={person} />
        <text x="58" y="218" className={cap}>EHR</text>
        <text x="58" y="248" className="fill-ink text-[17px] font-bold">Order entry</text>
        <text x="58" y="276" className={does}>The ordering clinician selects</text>
        <text x="58" y="296" className={does}>and signs the CT order.</text>
        <text x="58" y="332" className={note}>The demo uses a mock EHR; a</text>
        <text x="58" y="348" className={note}>production EHR would call the</text>
        <text x="58" y="364" className={note}>same endpoints.</text>

        <line x1="282" y1="240" x2="458" y2="240" className={line} markerEnd={arrow} />
        <line x1="282" y1="240" x2="458" y2="240" className={flow} />
        <text x="370" y="230" textAnchor="middle" className={lab}>CDS Hooks 2.0</text>
        <text x="370" y="258" textAnchor="middle" className={note}>order-select, order-sign</text>

        <line x1="458" y1="320" x2="282" y2="320" className={line} markerEnd={arrow} />
        <line x1="458" y1="320" x2="282" y2="320" className={flow} />
        <text x="370" y="310" textAnchor="middle" className={lab}>CDS cards</text>
        <text x="370" y="338" textAnchor="middle" className={note}>ACR rating, contrast risk</text>

        {/* FHIR */}
        <rect x="930" y="130" width="246" height="170" className={srv} />
        <text x="948" y="156" className={cap}>FHIR SERVER</text>
        <text x="948" y="174" className={note}>R5 (R4 shapes supported)</text>
        <text x="948" y="200" className={small}>Reads: Patient, Condition,</text>
        <text x="948" y="216" className={small}>AllergyIntolerance, Observation,</text>
        <text x="948" y="232" className={small}>MedicationRequest, ImagingStudy,</text>
        <text x="948" y="248" className={small}>DiagnosticReport</text>
        <text x="948" y="272" className={small}>Writes: ServiceRequest,</text>
        <text x="948" y="288" className={small}>Provenance</text>

        <line x1="928" y1="190" x2="762" y2="190" className={line} markerEnd={arrow} />
        <line x1="928" y1="190" x2="762" y2="190" className={flow} />
        <text x="845" y="180" textAnchor="middle" className={lab}>Patient context</text>

        <line x1="762" y1="250" x2="928" y2="250" className={line} markerEnd={arrow} />
        <line x1="762" y1="250" x2="928" y2="250" className={flow} />
        <text x="845" y="240" textAnchor="middle" className={lab}>Approved protocol</text>

        {/* DICOMweb */}
        <rect x="930" y="330" width="246" height="100" className={srv} />
        <text x="948" y="356" className={cap}>DICOMWEB SERVER</text>
        <text x="948" y="374" className={note}>QIDO-RS and WADO-RS</text>
        <text x="948" y="398" className={small}>Prior imaging studies (series</text>
        <text x="948" y="414" className={small}>and rendered slices)</text>

        <line x1="928" y1="380" x2="762" y2="380" className={line} markerEnd={arrow} />
        <line x1="928" y1="380" x2="762" y2="380" className={flow} />
        <text x="845" y="370" textAnchor="middle" className={lab}>Prior imaging</text>

        {/* source documents */}
        <path d="M380 498 V478 H840 V498" className={line} />
        <line x1="610" y1="498" x2="610" y2="424" className={line} markerEnd={arrow} />
        <line x1="610" y1="498" x2="610" y2="424" className={flow} />
        <text x="626" y="458" className={note13}>Retrieved passages are quoted; each quote is verified on its source page.</text>

        <rect x="275" y="498" width="210" height="72" className={doc} />
        <text x="291" y="530" className={src}>ACR Appropriateness</text>
        <text x="291" y="549" className={src}>Criteria</text>

        <rect x="505" y="498" width="210" height="72" className={doc} />
        <text x="521" y="530" className={src}>ACR Manual on</text>
        <text x="521" y="549" className={src}>Contrast Media</text>

        <rect x="735" y="498" width="210" height="72" className={doc} />
        <text x="751" y="520" className={src}>Institutional CT</text>
        <text x="751" y="538" className={src}>protocol manual</text>
        <text x="751" y="558" className={note}>pluggable (demo: UW/GE CT)</text>
      </svg>
    </div>
  );
}

/* ---------------------------------------------------------------- links and copy */

function Go({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="inline-flex items-center gap-1.5 font-semibold text-guest underline decoration-guest/30 underline-offset-[3px] hover:decoration-guest">
      {children} <ArrowRight className="size-3.5" aria-hidden />
    </a>
  );
}

function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-ctl border border-rule-strong bg-panel py-1 pl-3 pr-1">
      <code className="code min-w-0 flex-1 truncate">{text}</code>
      <button onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }).catch(() => {}); }}
        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-ctl px-2 text-meta font-semibold text-ink-2 hover:bg-hover hover:text-ink" aria-label={`Copy ${text}`}>
        {done ? <><Check className="size-3.5 text-ok" strokeWidth={3} /> Copied</> : <><Copy className="size-3.5" /> Copy</>}
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- how a proposal is made */

const FAST = [
  "Search hands the model a few pages, not the whole manual.",
  "One model call writes the exam, then the protocol. Each shows as it is written.",
  "Contrast is fixed rules, so it adds no waiting.",
];
const ACCURATE = [
  "ACR appropriateness comes first. A different exam is proposed only when ACR calls it usually appropriate, and the radiologist chooses.",
  "Contrast is decided by fixed rules, never by the model.",
  "The model can only choose among the pages it was given. Every quote is looked up on its page: that shows the citation is real, not that the choice is right.",
  "An order that names no body region gets no proposal, only a request to clarify it.",
];

/** What happens between opening an order and the checked proposal, drawn as a flow in three lanes: the sources
 *  read, the steps ProtocolIQ runs left to right, and the answers as they reach the screen. The three decisions
 *  run in a fixed order: ACR appropriateness, then contrast, then the protocol. Outlined steps are rules, search
 *  and checks; the solid ultramarine steps are the two halves of the one language-model call. */
function Pipeline({ info }: { info: AboutInfo | null }) {
  const n = (x: number | undefined) => (x == null ? "" : x.toLocaleString());
  const acrSub = info ? `${n(info.acr_scenarios)} scenarios with a CT option` : "rating tables";
  const ruleSub = info ? `${n(info.contrast_rules)} cited rule passages` : "rule passages";
  const uwSub = info ? `${n(info.uw_protocols)} protocols${info.uw_pages ? ` · ${n(info.uw_pages)} pages` : ""}` : "protocol manual";
  const line = "stroke-ink [stroke-width:1.5]";
  const feed = "stroke-ink-2 [stroke-width:1]";
  const title = "caps fill-ink text-[12px]";
  const note = "fill-mute text-[12px]";
  const shelf = (x: number, l1: string, l2: string) => (
    <>
      <text x={x + 10} y={45} className="fill-ink text-[12px] font-bold">{l1}</text>
      <text x={x + 10} y={62} className={note}>{l2}</text>
    </>
  );
  const step = (x: number, w: number, head: string, l1: string, l2: string, model = false) => (
    <g>
      <rect x={x} y={150} width={w} height={84} className={model ? "fill-guest" : cx("fill-sheet", line)} />
      <text x={x + 10} y={176} className={model ? "caps fill-white text-[12px]" : title}>{head}</text>
      <text x={x + 10} y={198} className={model ? "fill-white text-[12px]" : "fill-ink-2 text-[12px]"}>{l1}</text>
      <text x={x + 10} y={215} className={model ? "fill-white text-[12px]" : "fill-ink-2 text-[12px]"}>{l2}</text>
    </g>
  );
  const answer = (cx0: number, label: string, lit: string) => (
    <g className={lit}>
      <rect x={cx0 - 62} y={342} width={124} height={26} className="fill-ink" />
      <text x={cx0} y={359} textAnchor="middle" className="caps fill-white text-[12px]">{label}</text>
    </g>
  );
  return (
    <figure className="reveal border-2 border-ink">
      <figcaption className="caps flex flex-wrap items-center justify-between gap-x-6 gap-y-0.5 bg-ink px-4 py-1 text-meta text-sheet">
        <span>From click to proposal</span>
        <span className="flex flex-wrap items-center gap-x-4">
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 bg-guest ring-1 ring-sheet/70" aria-hidden />Language model</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2.5 border border-sheet" aria-hidden />Rules, search and checks: no model</span>
        </span>
      </figcaption>

      <div className="scroll-thin overflow-x-auto px-4 py-4" tabIndex={0} role="group" aria-label="Workflow diagram, scrolls sideways on a narrow screen">
        <svg viewBox="0 0 976 396" className="block h-auto w-full min-w-[880px]" role="img" aria-labelledby="piq-flow-title piq-flow-desc">
          <title id="piq-flow-title">How a proposal is made, from opening the order to the three answers</title>
          <desc id="piq-flow-desc">
            Opening an order reads the patient chart from FHIR, and keyword search narrows the ACR Appropriateness Criteria and the UW protocol
            manual to a few candidate pages. The three decisions then run in a fixed order. First, the language model picks the ACR scenario and
            rating for the exam. That is a gate: an order that is not appropriate does not go on as written, and a better-rated CT is proposed
            in its place. Second, fixed rules from the ACR Manual on Contrast Media decide contrast for the chosen exam, with no model. Third,
            the same model call chooses the protocol, given the exam and the contrast answer. Every quote is then looked up on its cited page
            before the proposal is ready to approve.
          </desc>
          <defs>
            <marker id="piq-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 Z" className="fill-ink" /></marker>
            <marker id="piq-feed" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 Z" className="fill-ink-2" /></marker>
          </defs>

          {/* lanes */}
          <text x={0} y={12} className={title}>Sources</text>
          <text x={0} y={136} className="caps fill-guest text-[12px]">ProtocolIQ</text>
          <text x={0} y={359} className={title}>On screen</text>
          <line x1={0} y1={326} x2={976} y2={326} className="stroke-rule" />

          {/* sources: the chart, and the three documents on one shelf */}
          <path d="M60,22 H160 L170,32 V78 H60 Z" className="fill-panel stroke-rule-strong" />
          <path d="M160,22 V32 H170" className="fill-none stroke-rule-strong" />
          {shelf(60, "Patient chart", "FHIR record")}
          <rect x={188} y={22} width={788} height={56} className="fill-panel stroke-rule-strong" />
          <path d="M462,22 V78 M700,22 V78" className="fill-none stroke-rule-strong" />
          {shelf(188, "ACR Appropriateness Criteria", acrSub)}
          {shelf(462, "ACR Manual on Contrast Media", ruleSub)}
          {shelf(700, "UW/GE CT Protocols v11", uwSub)}
          <g className={cx("fill-none", feed)}>
            <line x1={115} y1={78} x2={115} y2={148} markerEnd="url(#piq-feed)" />
            <line x1={243} y1={78} x2={243} y2={157} markerEnd="url(#piq-feed)" />
            <line x1={590} y1={78} x2={590} y2={148} markerEnd="url(#piq-feed)" />
            <line x1={900} y1={78} x2={900} y2={148} markerEnd="url(#piq-feed)" />
          </g>
          <text x={251} y={100} className={note}>criteria and protocols searched</text>
          <text x={598} y={100} className={note}>rule passages</text>
          <text x={892} y={100} textAnchor="end" className={note}>cited pages looked up</text>

          {/* one model call writes decision 1, then decision 3 */}
          <path d="M379,148 V132 H737 V148" className="fill-none stroke-guest [stroke-width:1.5]" />
          <text x={389} y={126} className="caps fill-guest text-[12px]">One model call</text>

          {/* the click */}
          <circle cx={24} cy={192} r={6} className="fill-ink" />
          <text x={24} y={176} textAnchor="middle" className={title}>Click</text>
          <text x={24} y={214} textAnchor="middle" className="fill-ink text-[12px] font-bold">Order</text>
          <text x={24} y={229} textAnchor="middle" className="fill-ink text-[12px] font-bold">opened</text>

          {/* a pulse runs the line; the boxes are drawn over it, so it shows only between steps */}
          <circle cx={40} cy={192} r={4.5} className="run-line fill-guest" />

          {/* steps */}
          {step(60, 110, "Read the chart", "eGFR, allergies,", "meds, weight")}
          <g>
            <path d="M188,150 L298,168 V216 L188,234 Z" className={cx("fill-sheet", line)} />
            <text x={198} y={182} className={title}>Find candidates</text>
            <text x={198} y={202} className="fill-ink-2 text-[12px]">keyword search</text>
          </g>
          {step(314, 130, "1  Right exam?", "model picks the ACR", "scenario and rating", true)}
          {step(530, 120, "2  Contrast safe?", "fixed rules, for", "the chosen exam")}
          {step(668, 138, "3  Which protocol?", "model picks it, given", "exam and contrast", true)}
          {step(824, 152, "Check every quote", "found on its page,", "or flagged")}

          {/* the ACR gate */}
          <text x={487} y={166} textAnchor="middle" className={title}>ACR gate</text>
          <path d="M487,174 L505,192 L487,210 L469,192 Z" className="fill-sheet stroke-ink [stroke-width:2]" />
          <text x={496} y={244} className={note}>not appropriate</text>
          <rect x={399} y={262} width={176} height={50} className={cx("fill-sheet", line)} />
          <text x={409} y={283} className="fill-ink text-[12px] font-bold">Order stops as written</text>
          <text x={409} y={300} className="fill-ink-2 text-[12px]">a better-rated CT is proposed</text>

          <g className={cx("fill-none", line)}>
            <line x1={32} y1={192} x2={58} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={170} y1={192} x2={186} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={298} y1={192} x2={312} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={444} y1={192} x2={468} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={505} y1={192} x2={528} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={650} y1={192} x2={666} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={806} y1={192} x2={822} y2={192} markerEnd="url(#piq-arrow)" />
            <line x1={487} y1={210} x2={487} y2={260} markerEnd="url(#piq-arrow)" />
            {/* to the screen */}
            <line x1={372} y1={234} x2={372} y2={340} markerEnd="url(#piq-arrow)" />
            <line x1={612} y1={234} x2={612} y2={340} markerEnd="url(#piq-arrow)" />
            <line x1={748} y1={234} x2={748} y2={340} markerEnd="url(#piq-arrow)" />
            <line x1={900} y1={234} x2={900} y2={340} markerEnd="url(#piq-arrow)" />
          </g>

          {/* answers as they reach the screen */}
          {answer(372, "1  Right exam?", "lit-1")}
          {answer(612, "2  Contrast safe?", "lit-2")}
          {answer(748, "3  Which protocol?", "lit-3")}
          <text x={560} y={388} textAnchor="middle" className={note}>shown in this order, as each is decided</text>
          <g className="lit-4">
            <rect x={824} y={342} width={152} height={26} className={cx("fill-sheet", line)} />
            <text x={900} y={359} textAnchor="middle" className={title}>Ready to approve</text>
          </g>
          <text x={900} y={388} textAnchor="middle" className={note}>every quote verified</text>
        </svg>
      </div>

      <div className="grid border-t-2 border-ink sm:grid-cols-2">
        {([["Why it is fast", FAST], ["What is checked", ACCURATE]] as const).map(([head, items]) => (
          <div key={head} className="border-b border-rule px-4 py-3 last:border-b-0 sm:border-b-0 sm:border-l sm:first:border-l-0">
            <h3 className="caps text-meta">{head}</h3>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-2 marker:text-rule-strong">{items.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ))}
      </div>
    </figure>
  );
}

/* ---------------------------------------------------------------- copy */

const STAKES: [string, string][] = [
  ["The wrong exam", "The patient is scanned with an exam ACR rates low for the indication when a better-rated one existed."],
  ["Contrast not checked", "IV contrast is given despite poor kidney function or a prior reaction, or the scan waits while someone looks it up."],
  ["The wrong protocol", "Wrong phases, timing or size version. The scan may have to be repeated, with a second dose of radiation and contrast."],
];

const ROLES: { who: string; where: string; what: string; href: string; cta: string }[] = [
  { who: "Ordering clinician", where: "At order entry, in their own EHR",
    what: "A CDS Hooks card appears while the order is still a draft: how ACR rates this exam for this indication, the better-rated CT if there is one, and any contrast risk on the patient's record. The card is built from the ACR tables and the contrast rules alone, with no model call. One click changes the order.",
    href: "#/p/9545ef3d-5ccb-848d-b126-737ebf1f14c2/orders", cta: "Try order entry on a patient with acute kidney injury" },
  { who: "Radiologist", where: "The protocoling worklist",
    what: "The worklist is sorted by urgency with contrast safety already checked. Opening an order gives the exam, the contrast decision and the UW protocol, with the cited page beside each answer. Approve, or edit first.",
    href: "#/queue/wl-e10", cta: "Open a high-risk order" },
  { who: "CT technologist", where: "Scanner setup and the protocol library",
    what: "The approved protocol is laid out in the order the console asks for it: position, scout, each series, contrast, recons. Every value opens the manual page it was read from.",
    href: "#/library", cta: "Browse the protocol library" },
];

const RESPONSIBLE: [string, string][] = [
  ["The radiologist decides", "A proposal can be approved, edited or ignored. An approval is written to FHIR as a ServiceRequest, with a Provenance record that names the radiologist as verifier and ProtocolIQ as the software that drafted it."],
  ["Two stops, not ten alerts", "Approval is interrupted for two things only: high-risk contrast, and a proposal with a gap in its evidence (no matching ACR scenario, a quote not found on its page, an order too vague to protocol). The radiologist confirms the review, the server enforces it, and it is written to the order. A STAT order is not held for a missing or old eGFR: the same manual says so, and the rule cites the page."],
  ["Synthetic patients only", "Every patient, lab and history in the demo is synthetic. The server's keys stay on the server and never reach the browser."],
  ["Images follow the patient identifier", "Studies are matched to a chart by the identifier on the FHIR record, never by name."],
];

/* ---------------------------------------------------------------- page */

const NEW: [string, string][] = [
  ["Evidence you can open", "Each answer links to the page it came from, shown as the real page with the quoted words highlighted. A reviewer checks the source in one click instead of trusting a summary."],
  ["Rules and model kept apart", "The panel says which answers were decided by fixed rules and which were proposed by the model. Contrast safety is always rules."],
  ["One service behind three screens", "The same sources and rules answer at order entry, on the radiologist's worklist and at the scanner. The order-entry card is a fast check from the rating tables and the contrast rules alone, and gives no rating when it cannot tell; the full proposal is the one a radiologist approves."],
];

/** Counts up to a number once it is known. Reduced motion shows the number at once. */
// The numbers shown before the server answers. They are the real ones, checked against /api/about on
// 2026-12-02 (which replaces them when it arrives), so the page never shows a placeholder or a number on its
// way up to the true one.
const KNOWN: AboutInfo = {
  acr_topics: 210, acr_scenarios: 901, acr_ct_rows: 4703, uw_protocols: 167, uw_pages: 1290, contrast_rules: 11, orders: 0,
  eval: { correct: 20, total: 20, cited: 20, median_seconds: 11.1, ran: "2026-12-02" },
  cds_discovery: `${location.origin}/cds-services`, fhir_server: "https://hackathon.siim.org/fhir",
};

/** A short way through the product on cases that are already there. They are separate examples, each on its own
 *  patient (steps 2 and 3 share one order): no single order is carried from the first card to the last. */
const TOUR: { who: string; title: string; href: string; body: string }[] = [
  { who: "Ordering clinician", title: "Place an order", href: "#/p/9545ef3d-5ccb-848d-b126-737ebf1f14c2/orders/new",
    body: "Zackary Schultz has acute kidney injury. Use the two example buttons: one order gets a contrast warning, the vague one is asked for more. Nothing is saved unless you sign." },
  { who: "Radiologist", title: "Approve a high-risk order", href: "#/queue/wl-e10",
    body: "Evander Lindqvist: a STAT bleed with eGFR 28. Read the three answers, open the cited page, tick the review box, then approve." },
  { who: "Technologist", title: "Set up the scanner", href: "#/queue/wl-e10/setup",
    body: "Evander Lindqvist's order again, as the console asks for it. It says Draft, do not scan, until a radiologist approves; every value opens its manual page." },
  { who: "Radiologist", title: "See a wrong order caught", href: "#/queue/demo-015",
    body: "Jean SIIM: lung screening ordered with contrast. ACR rates it 1 of 9, a different exam is proposed, and the button says it changes the order." },
];

function Tour() {
  return (
    <section aria-label="Guided tour" className="mt-10 border-2 border-ink">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule px-4 py-2.5">
        <h2 className="text-lead font-extrabold tracking-[-0.015em]">Try it in four steps</h2>
        <span className="text-meta text-mute">Four separate examples on synthetic patients · about five minutes</span>
      </div>
      <ol className="grid sm:grid-cols-2 lg:grid-cols-4">
        {TOUR.map((t, n) => (
          <li key={t.href} className="border-b border-rule last:border-b-0 sm:border-r sm:even:border-r-0 sm:[&:nth-last-child(-n+2)]:border-b-0 lg:border-b-0 lg:even:border-r lg:last:border-r-0">
            <a href={t.href} className="group flex h-full flex-col px-4 py-3.5 transition-colors hover:bg-panel">
              <span className="caps text-meta text-mute">Step {n + 1} · {t.who}</span>
              <span className="mt-1 font-bold text-ink">{t.title}</span>
              <span className="mt-1 flex-1 text-ink-2">{t.body}</span>
              <span className="mt-2.5 inline-flex items-center gap-1.5 font-semibold text-guest">Open <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Fact({ value, suffix, label, i }: { value: number | undefined; suffix?: string; label: string; i: number }) {
  const v = value ?? null;
  return (
    <div className="rise border-t-[1.5px] border-ink pt-2.5" style={{ "--i": 4 + i } as CSSProperties}>
      <dd className="text-[26px] font-extrabold leading-none tracking-[-0.03em]">{v == null ? "…" : v.toLocaleString()}{v != null && suffix}</dd>
      <dt className="mt-1.5 text-meta text-mute">{label}</dt>
    </div>
  );
}

export function About({ onWatch }: { onWatch: () => void }) {
  const [info, setInfo] = useState<AboutInfo | null>(KNOWN);
  useEffect(() => { api.about().then(setInfo).catch(() => {}); }, []);
  const ev = info?.eval;
  const cases = ev?.total ?? 20;
  const pages = info?.uw_pages;
  const i = (n: number) => ({ "--i": n }) as CSSProperties;

  return (
    <div className="guest min-h-full bg-sheet">
      <div className="mx-auto max-w-[1040px] px-4 pb-14 pt-8 sm:px-8 sm:pt-12">
        <header>
          <div className="rise flex items-center gap-2.5" style={i(0)}><PIQLogo size={26} /><span className="text-lead font-extrabold tracking-[-0.01em] text-guest">ProtocolIQ</span></div>
          <h1 className="rise mt-5 max-w-[22ch] text-[2.25rem] font-extrabold leading-[1.06] tracking-[-0.035em] [text-wrap:balance] sm:text-[3rem]" style={i(1)}>
            Guideline-grounded CT protocoling, from clinical order to technologist-ready setup.
          </h1>
          <p className="rise mt-5 max-w-[64ch] text-lead font-normal text-ink-2" style={i(2)}>
            Before any CT is scanned, someone has to settle three things: whether it is the right exam, whether contrast is safe for this patient, and
            which scanner protocol to run. ProtocolIQ drafts all three inside the EHR, shows the page behind every answer, and leaves the sign-off with
            the radiologist.
          </p>
          <div className="rise mt-7 flex flex-wrap items-center gap-x-6 gap-y-3" style={i(3)}>
            <BorderBeam size="sm" theme="light" colorVariant="ocean" borderRadius={4} strength={0.9}>
              <a href="#/queue" className="inline-flex h-11 items-center gap-2 rounded-ctl bg-guest px-5 font-semibold text-guest-ink transition-[background-color,transform] duration-150 hover:bg-guest-strong active:scale-[0.97]">
                Open the protocoling worklist <ArrowRight className="size-4" aria-hidden />
              </a>
            </BorderBeam>
            <Go href="#/queue/wl-e10">See a high-risk order protocoled</Go>
            <button onClick={onWatch} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-ui font-semibold text-guest underline underline-offset-4"><Play className="size-4" aria-hidden />Watch the demo · 2:46</button>
          </div>
          <dl className="mt-10 grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
            <Fact i={0} value={info?.acr_scenarios} label="ACR clinical scenarios searched for the right exam" />
            <Fact i={1} value={info?.uw_protocols} label="scanner protocols, matched by indication and weight" />
            <Fact i={2} value={pages} label="pages of protocol manual, each one citable" />
            <Fact i={3} value={ev?.correct} suffix={ev ? ` of ${ev.total}` : undefined} label="development cases given the expected protocol" />
          </dl>
          <Tour />
        </header>

        <div className="mt-10"><WalkthroughPreview onWatch={onWatch} /></div>
        <a href="#/team" className="mt-4 inline-flex min-h-9 items-center gap-1 text-ui font-semibold text-guest underline underline-offset-4">Meet the team behind ProtocolIQ <ArrowRight className="size-4" aria-hidden /></a>

        <Section id="problem" title="Protocoling a CT order means checking three sources by hand"
          lead={<>One generic order can map to several scanner protocols. Choosing the right one means checking the indication against ACR guidance, the chart for kidney function, allergies and medications, and a protocol manual of {pages ? pages.toLocaleString() : "over a thousand"} pages, usually in the middle of a reading list.</>}>
          <Workflow />
          <Head>What a miss costs the patient</Head>
          <Items>{STAKES.map(([term, body]) => <Item key={term} term={term}>{body}</Item>)}</Items>
        </Section>

        <Section id="people" title="One order, three people, the screens they already use"
          lead="Nothing new to open. Each person meets ProtocolIQ at the moment they already touch the order, and each sees only what their step needs.">
          <Items>
            {ROLES.map((r) => (
              <Item key={r.who} term={r.who} sub={r.where}>
                <p>{r.what}</p><div className="mt-2"><Go href={r.href}>{r.cta}</Go></div>
              </Item>
            ))}
          </Items>
        </Section>

        <Section id="how" title="How a proposal is made"
          lead="Three decisions, always in the same order: ACR appropriateness first, then contrast safety, then the protocol. The language model is called once, and every quote it writes is looked up on the page it cites.">
          <Pipeline info={info} />
          <Head>What is new here</Head>
          <Items>{NEW.map(([term, body]) => <Item key={term} term={term}>{body}</Item>)}</Items>
        </Section>

        <Section id="integration" title="Fits the systems a hospital already runs"
          lead="Standard clinical interfaces—CDS Hooks 2.0, FHIR R5/R4, and DICOMweb—connect ProtocolIQ to EHR order entry, PACS priors, and site-specific protocol manuals.">
          <Integration />
          <Head>Connect an EHR</Head>
          <Items>
            <Item term="CDS Hooks 2.0 discovery" sub="order-select and order-sign, with prefetch">
              <CopyLine text={info?.cds_discovery ?? "…/cds-services"} />
              <p className="mt-2">Register this URL as an external CDS service. The demo EHR around this page calls the same endpoints an outside EHR would, and its cards link back to the full cited proposal.</p>
            </Item>
            <Item term="Write-back" sub={info?.fhir_server ?? "FHIR server"}>
              An approved protocol is written to the order as a <span className="code">ServiceRequest</span>, with a <span className="code">Provenance</span> record of who approved it.
            </Item>
          </Items>
        </Section>

        <Section id="demo-data" title="Tested on a worklist, checkable on every order"
          lead="The app is live. Every figure below can be reproduced, and every proposal carries its own check.">
          <Items>
            <Item term="Drafted live">
              <p>Each proposal is drafted when its order is opened, from that patient's chart as it stands.</p>
              <div className="mt-2"><Go href="#/queue">Open the worklist and pick any order</Go></div>
            </Item>
            <Item term="Synthetic worklist">
              The primary worklist contains 20 synthetic orders with exam names and reason-for-exam wording typical of a clinical worklist, paired with invented patients, labs, allergies, and histories (no real patient data). Selected SIIM Hackathon test patients, read from the organizers' FHIR and DICOMweb servers, are included to demonstrate live EHR retrieval and prior-study viewing.
            </Item>
            <Item term="Development benchmark">
              ProtocolIQ achieves {ev ? `${ev.correct}/${ev.total}` : "20/20"} protocol matches on the {cases} synthetic development cases used while building and tuning the prototype (internal sanity check only; prospective or held-out clinical validation has not yet been performed). Reproduce with <code className="code">uv run python -m eval.run_eval</code>.
            </Item>
            <Item term="Quote verification">
              Every cited ACR guideline and protocol-manual passage is checked verbatim against its cited PDF page, driving the in-app "N of N quotes found on page" check. It shows the citation is real, not that the choice is clinically right: that is the radiologist's review. A proposal with no matching ACR scenario, or a quote that was not found, cannot be approved until the radiologist confirms having reviewed it.
            </Item>
          </Items>
        </Section>

        <Section id="sign-off" title="Built for a radiologist's sign-off"
          lead="ProtocolIQ proposes. A clinician decides, and the record shows who did.">
          <Items>
            {RESPONSIBLE.map(([term, body]) => <Item key={term} term={term}>{body}</Item>)}
            <Item term="Fails in the open">
              When the FHIR server or the model cannot be reached, the app says so on screen and shows its saved snapshot or saved proposal, labelled as saved.
            </Item>
          </Items>
        </Section>

        <Section id="limits" title="Limits &amp; Notices">
          <Items>
            <Item term="Prototype only — not for clinical use">
              ProtocolIQ drafts protocol recommendations and setup summaries for radiologist review. It does not replace clinical judgment, does not directly program or push parameters to a physical CT scanner, and has not been clinically validated.
            </Item>
            <Item term="Protocol library notice">
              Protocol content in this demo comes from the University of Wisconsin–Madison CT Protocols for Revolution Apex Elite, Rev 11.0 (copyright 2025, School of Medicine and Public Health), shared publicly by UW C-TECC at <code className="code">ctecc.radiology.wisc.edu/protocols</code>. ProtocolIQ is a hackathon prototype and is not an official UW or GE HealthCare product. The protocols were written for UW's scanners and patients. Any site must have its own radiologists, physicists, and technologists review protocols before use. Not for clinical use.
            </Item>
            <Item term="Guideline attribution">
              Clinical appropriateness and contrast safety references cite the publicly available ACR Appropriateness Criteria and the ACR Manual on Contrast Media. ProtocolIQ is not affiliated with or endorsed by the American College of Radiology.
            </Item>
          </Items>
        </Section>
      </div>
    </div>
  );
}
