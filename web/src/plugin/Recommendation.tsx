// Live protocoling for one order, told in the order a radiologist reads it: one line that says whether anything
// needs a decision, then the three answers as short rows, then Approve. Evidence, the cited page and the model's
// reasoning stay closed until asked for; only an answer that is flagged opens on its own. A wide panel shows the
// cited page beside the evidence, a narrow (docked) one opens pages in the drawer.
import { ArrowRight, BadgeCheck, Check, ChevronDown, Loader2, MonitorCog, Pencil, RotateCcw, Undo2 } from "lucide-react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  api, ApiError, streamRecommendation, type AcrBrief, type ApprovalRecord, type Brief, type ContrastDecision, type Partial, type Phase, type ProtocolRef, type RecResult,
} from "../api";
import { ExamName } from "../exam";
import { AGENT, fmtDate, type Tone } from "../format";
import { ContrastDetails, ExamDetails, ProtocolDetails, Rating } from "../Parts";
import { PassagesContext, SourceView } from "../Source";
import { BorderBeam } from "border-beam";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import { Button, Flag, IconButton, Sheet, SourceContext, cx, inputCls, useWide, type SourceRequest } from "../ui";

type RowStatus = Tone | "pending" | "running";
interface RowData { status: RowStatus; flag?: ReactNode; answer: ReactNode; detail?: ReactNode }

export function contrastAnswer(d: ContrastDecision): { status: Tone; answer: string; flag?: string } {
  if (d.agent === "none") return { status: "ok", answer: "No IV contrast for this CT" };
  switch (d.decision) {
    case "ok": return { status: "ok", answer: "Give IV contrast" };
    case "precautions":
      // a STAT order is not held for a missing or old eGFR (ACR manual, emergency setting)
      if (d.hits.some((h) => h.rule_id === "EGFR_MISSING_STAT" || h.rule_id === "EGFR_STALE_STAT")) return { status: "warn", answer: "Give IV contrast; don't wait for an eGFR", flag: "Precautions" };
      return { status: "warn", answer: "Give IV contrast, with precautions", flag: "Precautions" };
    case "needs_data": return { status: "warn", answer: "Get a current eGFR before contrast", flag: "Needs labs" };
    case "high_risk":
      if (d.hits.some((h) => h.rule_id === "LIFE_THREATENING")) return { status: "risk", answer: "Prophylaxis; don't withhold if life-threatening", flag: "High risk" };
      return { status: "risk", answer: "Prophylaxis, or a non-contrast CT", flag: "High risk" };
    default: return { status: "neutral", answer: AGENT[d.agent] };
  }
}

const SEVERITY = { stop: 0, caution: 1, info: 2 } as const;

/** One short line for the contrast row. Rule messages read "finding: what to do"; the answer already says what
 *  to do, so a flagged answer shows only the finding, and says how many more rules fired. */
export function reasonLine(d: ContrastDecision): string | undefined {
  const hits = [...d.hits].sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
  const top = hits[0];
  if (!top) return undefined;
  if (top.severity === "info") return top.message.replace(/\.$/, "");
  const more = hits.filter((h) => h.severity !== "info").length - 1;
  return top.message.split(/[:;]/)[0] + (more > 0 ? ` · ${more} more rule${more > 1 ? "s" : ""}` : "");
}

/** The orb's motion for each step: wiring up to the record, scanning the sources, composing, then checking. */
const ORB: OrbState[] = ["connecting", "connecting", "searching", "composing", "solving"];

const STEPS: [string, string][] = [
  ["patient", "Reading the record"],
  ["contrast", "Applying the contrast rules"],
  ["candidates", "Searching the ACR and UW sources"],
  ["model", "Choosing the exam and protocol"],
  ["validate", "Checking every quote against its page"],
];

interface Live {
  step: string;
  started: number;
  exam?: { change: boolean; same: boolean; covers: boolean; ordered: AcrBrief | null; recommended: AcrBrief | null; variant: string | null; contrast: ContrastDecision };
  protocol?: ProtocolRef;
  phases?: Phase[];
  rationale?: string;
}

function phaseLine(phases: Phase[], agent: string): string {
  const short = (n: string) => n.replace(/\s*phase$/i, "").replace(/\s*\(.*?\)\s*/g, " ").trim();
  if (!phases.length) return "";
  if (phases.some((p) => p.delay_seconds != null)) return phases.map((p) => (p.delay_seconds != null ? `${short(p.name)} ${p.delay_seconds} s` : short(p.name))).join(" → ");
  return phases.map((p) => short(p.name)).join(" → ") + (agent === "none" ? "" : " (bolus-tracked)");
}

/* ---------------------------------------------------------------- the three answers */

const QUESTIONS = [
  { q: "Right exam?", source: "ACR Appropriateness Criteria" },
  { q: "Contrast safe?", source: "ACR Contrast Manual · fixed rules" },
  { q: "Which protocol?", source: "UW/GE CT Protocols v11" },
] as const;

function Glyph({ status }: { status: RowStatus }) {
  if (status === "running") return <Loader2 className="mt-[3px] size-4 shrink-0 animate-spin text-guest" aria-label="Working" />;
  if (status === "ok") return <Check className="mt-[3px] size-4 shrink-0 text-ok" strokeWidth={3} aria-label="OK" />;
  return null;
}

/** One answer: the question, the answer in a line, a short reason, and the source it rests on. The three stay
 *  together as the summary; choosing one opens its evidence directly beneath it, and the row and its evidence are
 *  boxed in ink as one card, like the open order in the worklist. A row with nothing to show yet is not a button. */
function AnswerRow({ n, row, wide, open, onToggle, children }: { n: number; row: RowData; wide: boolean; open: boolean; onToggle: (() => void) | null; children?: ReactNode }) {
  const { q, source } = QUESTIONS[n - 1];
  const quiet = row.status === "pending" || row.status === "running";
  const head = (
    <>
      <span className={cx("caps text-meta text-ink", wide && "pt-1")}>{q}</span>
      <span className={cx("min-w-0", wide ? "col-start-2 row-start-1" : "col-span-2 row-start-2 mt-1.5")}>
        <span className="flex items-start gap-x-2">
          {row.flag ? <span className="mt-0.5 shrink-0">{row.flag}</span> : <Glyph status={row.status} />}
          <span className={cx("min-w-0 text-lead leading-snug tracking-[-0.01em]", quiet ? "font-medium text-mute" : "font-bold text-ink")}>{row.answer}</span>
        </span>
        {row.detail && <span className="mt-0.5 block text-ink-2">{row.detail}</span>}
      </span>
      <span className={cx("flex min-w-0 items-center justify-end gap-1.5 text-meta transition-colors group-hover:text-ink", wide && "col-start-3 row-start-1 pt-1", open ? "font-semibold text-ink" : "text-mute")}>
        <span className="truncate">{source}</span>
        {onToggle && <ChevronDown className={cx("size-4 shrink-0 transition-transform duration-200", open && "rotate-180")} aria-hidden />}
      </span>
    </>
  );
  const grid = cx("grid w-full items-start gap-x-5 border-b border-rule px-4 py-3 text-left sm:px-5", wide ? "min-h-[70px] grid-cols-[132px_minmax(0,1fr)_auto]" : "grid-cols-[auto_minmax(0,1fr)]");
  if (!onToggle) return <div className={cx(grid, "group")}>{head}</div>;
  return (
    <div className="relative">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={open ? "answer-evidence" : undefined} title={open ? "Hide the evidence" : "Show the evidence"}
        className={cx(grid, "group cursor-pointer transition-colors", !open && "hover:bg-panel")}>{head}</button>
      {open && children}
      {/* the ink frame is drawn over the row and its evidence together, so the open answer reads as one taller card */}
      {open && <div aria-hidden className="pointer-events-none absolute inset-0 z-[2] border-2 border-ink" />}
    </div>
  );
}

/* ---------------------------------------------------------------- approval */

/** The approved protocol, printed like a dispensing label: who, what exam, which protocol, contrast, and where it was written. */
function ProtocolLabel({ brief, approval }: { brief: Brief; approval: ApprovalRecord }) {
  const at = new Date(approval.at);
  const when = Number.isNaN(at.getTime()) ? approval.at : `${fmtDate(approval.at.slice(0, 10))}, ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
  const rows: [string, ReactNode][] = [
    ["Exam", <ExamName text={approval.exam} />],
    ["Protocol", approval.protocol ? <><ExamName text={approval.protocol} />{approval.ge_numbers ? ` · GE #${approval.ge_numbers.split("/")[0]}` : ""}</> : "None chosen"],
    ["Contrast", <>{AGENT[approval.contrast as keyof typeof AGENT] ?? approval.contrast}{approval.contrast_risk?.length ? <span className="text-ink-2"> · high risk reviewed by the approver</span> : null}</>],
    ...(approval.evidence_gaps?.length ? [["Reviewed", approval.evidence_gaps.join(" ")] as [string, ReactNode]] : []),
    ...(approval.note ? [["Note", approval.note] as [string, ReactNode]] : []),
    ["Record", approval.fhir.ok
      ? <>Written to FHIR as <span className="code break-all">{approval.fhir.service_request}</span></>
      : approval.fhir.partial
        ? <span title={approval.fhir.error}>The order was written to FHIR as <span className="code break-all">{approval.fhir.service_request}</span>, but the record of who approved it was not. Undo and approve again to retry.</span>
        : <span title={approval.fhir.error}>Saved in ProtocolIQ. The FHIR server did not accept the write, so the order there is unchanged.</span>],
  ];
  return (
    <div className="print min-w-0 max-w-[640px] flex-[3_1_380px] border-2 border-ink bg-sheet" role="status">
      <div className="flex items-center justify-between gap-3 bg-ink px-3 py-1 text-white">
        <span className="caps flex items-center gap-1.5 text-meta"><Check className="size-3.5" strokeWidth={3} aria-hidden />Protocol approved</span>
        <span className="text-meta">{when} · Dr. Demo</span>
      </div>
      <div className="border-b border-rule px-3 py-1.5 text-lead font-extrabold tracking-[-0.01em]">
        {brief.patient?.name}{brief.patient?.age != null && <span className="ml-2 text-ui font-medium text-ink-2">{brief.patient.age} y · {brief.patient.sex ?? ""}</span>}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 px-3 py-2">
        {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-meta leading-5 text-mute">{k}</dt><dd className="min-w-0 font-semibold">{v}</dd></div>))}
      </dl>
    </div>
  );
}

export type ProposalStatus = "idle" | "running" | "ready" | "unclear" | "failed";

interface Approving { exam: string; protocolId: string | null; note: string; ack: boolean }

/** High-risk contrast is the one hard stop: these are the findings the approver must say they have reviewed. */
const highRisk = (d: ContrastDecision | null | undefined) => (d && d.agent !== "none" && d.decision === "high_risk" ? d.hits.filter((h) => h.severity !== "info") : []);

/** What the proposal could not ground in its sources. A quote found on its page shows the citation is real, not
 *  that the choice is right; a missing scenario or quote means nobody has checked that answer yet. */
function evidenceGaps(rec: RecResult["recommendation"]): string[] {
  const cited = [rec.acr_variant, rec.exam, rec.protocol, rec.phases, ...rec.settings].filter((f) => (Array.isArray(f.value) ? f.value.length > 0 : f.value != null));
  const missing = cited.filter((f) => f.status !== "supported").length;
  if (rec.needs_clarification) return ["the order names no body region, so the exam and protocol are my own choice"];
  return [
    ...(rec.exam.value ? [] : ["no ACR scenario matched, so the exam is unchecked against ACR"]),
    ...(rec.protocol.value ? [] : ["no UW protocol matched"]),
    ...(missing ? [`${missing} quote${missing > 1 ? "s" : ""} not found on the cited page`] : []),
  ];
}

/** The only things that stop an approval: high-risk contrast, and evidence the proposal could not ground. */
function ReviewAck({ risks, gaps, checked, onChange }: { risks: ContrastDecision["hits"]; gaps: string[]; checked: boolean; onChange: (v: boolean) => void }) {
  // the findings to review; "do not withhold for a life-threatening diagnosis" is guidance, not a finding
  const items = [...risks.filter((h) => h.rule_id !== "LIFE_THREATENING").map((h) => h.message.split(/[:;]/)[0]), ...gaps];
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-[3px] size-4 shrink-0 cursor-pointer accent-ink" />
      <span><b className="font-semibold">{risks.length ? "I have reviewed the contrast risk" : "I have reviewed this myself"}</b><span className="text-ink-2">: {items.join("; ")}. Recorded with the approval.</span></span>
    </label>
  );
}

function EditSheet({ open, onClose, brief, result, onApprove, busy, refused }: {
  open: boolean; onClose: () => void; brief: Brief; result: RecResult;
  /** The server refused the approval (it re-runs the checks on the exam chosen here): shown, with the review box. */
  refused: string | null;
  onApprove: (v: Approving) => void; busy: boolean;
}) {
  const rec = result.recommendation;
  const exams = [
    ...(rec.exam.value ? [{ v: rec.exam.value.procedure, r: rec.exam.value.rating, tag: rec.change_suggested ? "Recommended" : "Best-rated CT" }] : []),
    ...(rec.exam.value?.procedure !== brief.order.text ? [{ v: brief.order.text, r: rec.ordered_rating.value?.rating ?? null, tag: "As ordered" }] : []),
  ];
  const protos = [rec.protocol.value, ...rec.protocol_alternatives].filter(Boolean) as ProtocolRef[];
  const [exam, setExam] = useState(rec.change_suggested && exams[0] ? exams[0].v : brief.order.text);
  const unclear = !!rec.needs_clarification; // nothing was proposed: the protocol and the reason for it are the radiologist's
  const [proto, setProto] = useState<string | null>(unclear ? null : protos[0]?.id ?? null);
  const [note, setNote] = useState("");
  const [ack, setAck] = useState(false);
  // the contrast answer for the exam chosen here, which may not be the one the proposal led with
  const decision = exam === brief.order.text ? rec.contrast_ordered ?? rec.contrast : rec.contrast;
  const risks = highRisk(decision);
  const gaps = [...evidenceGaps(rec), ...(refused && !risks.length ? [refused.replace(/\.$/, "")] : [])];
  const opt = (active: boolean) => cx("flex cursor-pointer items-center gap-3 border-b border-rule px-2 py-2.5 transition-colors", active ? "bg-guest-soft" : "hover:bg-hover");
  return (
    <Sheet open={open} onClose={onClose} title="Edit before approving"
      footer={<div className="flex items-center justify-between gap-3"><span className="text-meta text-mute">{unclear ? "Choose a protocol and say which exam is meant." : "Your choices replace the proposal."}</span><Button variant="primary" loading={busy} disabled={(risks.length + gaps.length > 0 && !ack) || (unclear && (!proto || !note.trim()))} onClick={() => onApprove({ exam, protocolId: proto, note, ack })} icon={<Check className="size-4" />}>Approve</Button></div>}>
      <fieldset>
        <legend className="text-meta font-semibold text-mute">CT exam</legend>
        <div className="mt-1.5 border-t-2 border-ink">
          {exams.map((o) => (
            <label key={o.v} className={opt(exam === o.v)}>
              <input type="radio" name="exam" checked={exam === o.v} onChange={() => setExam(o.v)} />
              <ExamName text={o.v} className="min-w-0 flex-1 font-semibold" />
              <Rating r={o.r} />
              <span className="w-24 text-right text-meta text-mute">{o.tag}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-6">
        <legend className="text-meta font-semibold text-mute">UW protocol</legend>
        <div className="mt-1.5 border-t-2 border-ink">
          {protos.map((p) => (
            <label key={p.id} className={opt(proto === p.id)}>
              <input type="radio" name="proto" checked={proto === p.id} onChange={() => setProto(p.id)} />
              <ExamName text={p.name} className="min-w-0 flex-1 font-semibold" />
              <span className="text-meta text-mute">GE #{p.ge_numbers.split("/")[0]}</span>
            </label>
          ))}
          {!protos.length && <p className="py-2.5 text-mute">No UW protocol matched this order.</p>}
        </div>
      </fieldset>
      {risks.length + gaps.length > 0 && <div className="mt-6"><ReviewAck risks={risks} gaps={gaps} checked={ack} onChange={setAck} /></div>}
      <label className="mt-6 block">
        <span className="text-meta font-semibold text-mute">{unclear ? "Which exam is meant, and why (required)" : "Note to the technologist"}</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
          placeholder="Optional, e.g. confirm weight before choosing the dual-energy protocol."
          className={cx(inputCls, "mt-1.5 resize-none py-2.5")} />
      </label>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- component */

export function Recommendation({
  brief, preContrast, cache, setCache, onBriefChange, onProtocol, onContrast, onNext, onSetup, onStatus,
}: {
  /** Opens the scanner setup for the chosen protocol: the next step once a protocol is approved. */
  onSetup?: () => void;
  /** Where the proposal stands, for the scanner setup tab: it must not call a proposal that is still being made "none". */
  onStatus?: (s: ProposalStatus) => void;
  brief: Brief;
  preContrast: ContrastDecision | null; // iodinated check from the chart, before any proposal
  cache: Map<string, RecResult>;
  setCache: (id: string, r: RecResult) => void;
  onBriefChange: (b: Brief) => void;
  onProtocol: (p: ProtocolRef | null) => void;
  /** The contrast answer for the recommended exam, as soon as it is known (the scanner setup follows it). */
  onContrast: (d: ContrastDecision | null) => void;
  onNext?: (() => void) | null;
}) {
  const id = brief.order.order_id;
  const [result, setResult] = useState<RecResult | null>(cache.get(id) ?? null);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null); // which answer's evidence is open, if any
  const [pane, setPane] = useState<SourceRequest | null>(null); // wide: the page shown beside the open evidence
  const [editOpen, setEditOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [why, setWhy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null); // the server's reason for refusing an approval
  const [ack, setAck] = useState(false); // high-risk contrast: the approver has said they reviewed it
  const cancel = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const wide = useWide(root, 860);
  const passages = useContext(PassagesContext);
  const [, tick] = useState(0);

  const run = useCallback((fresh: boolean) => {
    cancel.current?.();
    setError(null);
    setOpen(null);
    setPane(null);
    setResult(null);
    setAck(false);
    setLive({ step: "patient", started: Date.now() });
    cancel.current = streamRecommendation(id, fresh, {
      onStage: (s) => setLive((l) => l && { ...l, step: s.step }),
      onCandidates: () => setLive((l) => l && { ...l, step: "model" }),
      onPartial: (p: Partial) =>
        setLive((l) => {
          if (!l) return l;
          if (p.kind === "exam") return { ...l, exam: { change: p.change, same: p.ordered_same_exam, covers: p.order_covers_pick, ordered: p.ordered, recommended: p.recommended, variant: p.variant, contrast: p.contrast } };
          if (p.kind === "protocol") { onProtocol(p.protocol); return { ...l, protocol: p.protocol }; }
          if (p.kind === "phases") return { ...l, phases: p.phases };
          return { ...l, rationale: p.text };
        }),
      onResult: (r) => { setCache(id, r); setResult(r); setLive(null); onProtocol(r.recommendation.protocol.value); },
      onError: (m) => { setError(m); setLive(null); },
    });
  }, [id, setCache, onProtocol]);

  useEffect(() => {
    const hit = cache.get(id);
    if (hit) { setResult(hit); onProtocol(hit.recommendation.protocol.value); }
    else run(false); // protocol on the fly as soon as the plugin opens
    return () => cancel.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((x) => x + 1), 200);
    return () => clearInterval(t);
  }, [live]);

  const proposal: ProposalStatus = live ? "running" : result ? (result.recommendation.needs_clarification ? "unclear" : "ready") : error ? "failed" : "idle";
  useEffect(() => { onStatus?.(proposal); }, [proposal, onStatus]);

  const approve = async (v: Approving) => {
    if (!result) return;
    const rec = result.recommendation;
    const p = [rec.protocol.value, ...rec.protocol_alternatives].find((x) => x?.id === v.protocolId) ?? null;
    const decision = v.exam === brief.order.text ? rec.contrast_ordered ?? rec.contrast : rec.contrast;
    if (highRisk(decision).length + evidenceGaps(rec).length > 0 && !v.ack) {
      setError("This proposal has something that needs your review. Confirm you have reviewed it, then approve.");
      return;
    }
    setApproving(true);
    setError(null);
    setRefused(null);
    try {
      const record = await api.approve(id, { exam: v.exam, protocol: p?.name ?? null, ge_numbers: p?.ge_numbers ?? null, note: v.note || null, rationale: rec.rationale, contrast_acknowledged: v.ack, evidence_acknowledged: v.ack });
      onBriefChange({ ...brief, status: "approved", approval: record });
      setEditOpen(false);
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) setRefused(e.message);
    } finally {
      setApproving(false);
    }
  };

  /* --- build the three answers from the final result, or from what has streamed so far --- */
  const rec = result?.recommendation;
  const ordered = rec ? rec.ordered_rating.value : live?.exam?.ordered ?? null;
  const best = rec ? rec.exam.value : live?.exam?.recommended ?? null;
  const contrast = rec ? rec.contrast : live?.exam?.contrast ?? null;
  const protocol = rec ? rec.protocol.value : live?.protocol ?? null;
  const phases = rec ? rec.phases.value ?? [] : live?.phases ?? null;
  const rationale = rec ? rec.rationale : live?.rationale ?? null;
  useEffect(() => { onContrast(contrast); }, [contrast, onContrast]);
  // decided by the server: one rule for the stream and the result
  const change = rec ? rec.change_suggested : !!live?.exam?.change;
  const same = rec ? rec.ordered_same_exam : !!live?.exam?.same;
  const covers = rec ? rec.order_covers_pick : !!live?.exam?.covers;
  const noMatch: RowData = { status: "neutral", answer: "No ACR scenario matches this indication", detail: "The exam as ordered is kept; check the choice yourself" };
  const nine = (r: number | null | undefined) => <b className="font-bold text-ink">{r ?? "?"} of 9</b>;

  const rated = (a: AcrBrief) => <>{nine(a.rating)}{a.category ? `, ${a.category.toLowerCase()}` : ""}</>;
  const row1: RowData = best
    ? change
      ? { status: "warn", flag: <Flag tone="warn">Change suggested</Flag>, answer: <>Change to <ExamName text={best.procedure} /></>,
          detail: <>ACR rates it {nine(best.rating)}{ordered ? <>; the order is rated {nine(ordered.rating)}</> : "; the order isn't rated for this scenario"}</> }
      : ordered && same
        ? { status: "ok", answer: "Keep the order", detail: <>ACR rates it {rated(ordered)}</> }
        // the order is not exactly one rated row (several regions, added perfusion, a protocol-style name): it stays as written
        : { status: "ok", answer: "Keep the order as written",
            detail: covers
              ? <>It includes <ExamName text={best.procedure} />, which ACR rates {nine(best.rating)}</>
              : <>ACR rates <ExamName text={(ordered ?? best).procedure} /> {nine((ordered ?? best).rating)}</> }
    : rec?.needs_clarification ? { status: "warn", flag: <Flag tone="warn">Unclear order</Flag>, answer: "Not checked: the order names no body region", detail: "Ask the ordering clinician which exam is meant" }
    : live?.exam ? noMatch
    : live ? { status: "running", answer: live.step === "model" ? "Choosing the best-rated CT…" : "Finding the ACR scenario…" }
    : rec ? noMatch
    : { status: "pending", answer: "Not started" };

  const pre = preContrast && brief.patient?.agent === "iodinated" ? preContrast : null;
  const c = contrast ? contrastAnswer(contrast) : pre ? contrastAnswer(pre) : null;
  const row2: RowData = rec?.needs_clarification
    ? { status: "neutral", answer: "Not decided until the exam is clear", detail: "Contrast is checked for the exam once it is named" }
    : c
    ? { status: c.status, flag: c.flag && (c.status === "risk" || c.status === "warn") ? <Flag tone={c.status}>{c.flag}</Flag> : undefined, answer: c.answer,
        detail: contrast ? (contrast.agent === "none" ? "Kidney function and allergies don't limit a non-contrast CT" : reasonLine(contrast)) : reasonLine(pre!) }
    : { status: live ? "running" : "pending", answer: "Checking kidneys and allergies…" };

  const protoUnverified = !!rec && rec.protocol.status !== "supported";
  const row3: RowData = protocol
    ? { status: protoUnverified ? "warn" : rec ? "ok" : "accent", flag: protoUnverified ? <Flag tone="warn">Check the source</Flag> : undefined, answer: <ExamName text={protocol.name} />,
        detail: <>GE #{protocol.ge_numbers.split("/")[0]}{phases && phases.length ? <> · {phaseLine(phases, contrast?.agent ?? "iodinated")}</> : live ? " · reading the phases…" : ""}</> }
    : { status: live ? "running" : "pending", answer: live ? "Picking the UW protocol…" : rec?.needs_clarification ? "None proposed until the exam is clear" : rec ? "No UW protocol matched" : "Not chosen yet" };
  const rows = [row1, row2, row3];

  // the one line a reader needs first: is there anything to decide before approving?
  const issues: string[] = [];
  if (rec?.needs_clarification) issues.push("the order names no body region");
  else if (rec) {
    const d = contrast && contrast.agent !== "none" ? contrast.decision : null;
    if (d === "high_risk") issues.push("contrast is high risk");
    if (change) issues.push("a different exam is suggested");
    if (d === "needs_data") issues.push("contrast needs a current eGFR");
    if (d === "precautions") issues.push("contrast needs precautions");
    if (!best) issues.push("no ACR scenario matched");
    if (!protocol) issues.push("no UW protocol matched");
    else if (protoUnverified) issues.push("the protocol's source needs checking");
  }
  const COUNT = ["", "One thing", "Two things", "Three things", "Four things"];
  const verdict = issues.length ? `${COUNT[issues.length] ?? `${issues.length} things`} to check: ${issues.join(", ")}` : "Nothing flagged on this order";

  // high-risk contrast is the one hard stop: the approver confirms having reviewed it, and that is recorded
  const risks = rec ? highRisk(contrast) : [];
  const gaps = rec ? evidenceGaps(rec) : [];
  const mustAck = risks.length + gaps.length > 0;
  const unclear = !!rec?.needs_clarification;

  const cited = rec ? [rec.acr_variant, rec.exam, rec.protocol, rec.phases, ...rec.settings].filter((f) => (Array.isArray(f.value) ? f.value.length > 0 : f.value != null)) : [];
  const unsupported = cited.filter((f) => f.status !== "supported").length;
  const approved = brief.status === "approved" ? brief.approval : null;
  // docked: the printed label is taller than the bar it replaces, so bring it into view when the approval lands
  const approvedAt = approved?.at;
  useEffect(() => { if (approvedAt) bar.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [approvedAt]);
  const secs = live ? ((Date.now() - live.started) / 1000).toFixed(0) : "0";
  const stepAt = live ? Math.max(0, STEPS.findIndex(([k]) => k === live.step)) : -1;

  // wide: each answer has a page it rests on; show it until the reader opens another citation
  const defaults = useMemo<(SourceRequest | null)[]>(() => {
    if (!rec) return [null, null, null];
    const hit = rec.contrast.agent === "none" ? undefined : [...rec.contrast.hits].sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]).find((h) => h.citation_id);
    return [
      rec.acr_variant.citation_id ? { passageId: rec.acr_variant.citation_id, quote: rec.acr_variant.quote, status: rec.acr_variant.status } : null,
      hit ? { passageId: hit.citation_id, quote: hit.quote, status: "supported" } : null,
      rec.protocol.citation_id ? { passageId: rec.protocol.citation_id, quote: rec.protocol.quote, status: rec.protocol.status } : null,
    ];
  }, [rec]);
  useEffect(() => { setPane(open ? defaults[open - 1] : null); }, [defaults, open]);
  // a flagged answer opens on its own, the most serious first; a clean proposal stays closed
  useEffect(() => {
    if (!rec) return;
    setOpen(row2.status === "risk" ? 2 : row1.status === "warn" ? 1 : row2.status === "warn" ? 2 : row3.status === "warn" ? 3 : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const details = (n: number): ReactNode => {
    if (n === 1) return rec && result ? <ExamDetails result={result} /> : null;
    if (n === 2) return contrast ? (
      <ContrastDetails decision={contrast} orderedDiffers={rec?.contrast_ordered && rec.contrast_ordered.agent !== rec.contrast.agent
        ? `The exam as ordered ${rec.contrast_ordered.agent === "none" ? "was non-contrast" : "used IV contrast"}; this answer is for the recommended exam.` : null} />
    ) : pre ? <ContrastDetails decision={pre} /> : null;
    return rec && result ? <ProtocolDetails result={result} /> : null;
  };

  const stepLabel = live ? STEPS[stepAt]?.[1] ?? "Working" : "";
  const HEAD = "min-w-0 flex-1 basis-[18rem] text-title font-extrabold tracking-[-0.02em] [text-wrap:balance]";
  // the bottom line first; how the proposal was made (reasoning, quote check, re-run) sits quietly beside it
  const status = (
    <BorderBeam size="line" theme="light" colorVariant="ocean" active={!!live} strength={0.85} borderRadius={0} className="!block shrink-0">
    <div className="px-4 pb-3 pt-3.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {live ? (
          <p className={cx(HEAD, "flex items-center gap-2.5")} role="status">
            <ThinkingOrb state={ORB[stepAt] ?? "working"} size={20} theme="light" color="#1b2fcb" aria-hidden className="shrink-0" />
            <span className="min-w-0">{stepLabel}<span className="ml-2 font-medium text-mute">{secs} s</span></span>
          </p>
        ) : rec ? <p className={HEAD}>{verdict}</p>
          : <p className={cx(HEAD, "text-mute")}>{error ? "The proposal could not be made" : "Waiting to start"}</p>}
        <span className="-my-1 flex shrink-0 items-center gap-x-3">
          {(rationale || live) && (
            <button type="button" onClick={() => setWhy((v) => !v)} aria-expanded={why} aria-controls="proposal-reasoning"
              className={cx("flex h-8 cursor-pointer items-center gap-1 font-semibold transition-colors hover:text-ink", why ? "text-ink" : "text-ink-2")}>
              Reasoning<ChevronDown className={cx("size-4 transition-transform duration-200", why && "rotate-180")} aria-hidden />
            </button>
          )}
          {rec && !live && (
            <>
              {cited.length === 0 ? null : unsupported
                ? <span className="flex items-center gap-2 whitespace-nowrap font-semibold" title="A quote that is not on its page has not been checked by anyone yet"><Flag tone="risk">{unsupported} not found</Flag>{cited.length - unsupported} of {cited.length} quotes found on page</span>
                : <span className="flex items-center gap-1.5 whitespace-nowrap font-semibold text-guest" title="Every quote was found word for word on the page it cites. This checks the citation, not the clinical choice: that is your review."><BadgeCheck className="size-4" aria-hidden />{cited.length} of {cited.length} quotes found on page</span>}
              <IconButton label="Re-run live" className="-ml-2" onClick={() => run(true)}><RotateCcw className="size-4" aria-hidden /></IconButton>
            </>
          )}
        </span>
      </div>
      {why && (rationale || live) && (
        <div id="proposal-reasoning" className="fade mt-2.5 max-w-[80ch]">
          {rationale
            ? <p className="text-ink-2">{rationale}{live && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-guest" />}</p>
            : <p className="text-mute">The explanation appears here as it is written.</p>}
          {result && !live && (
            <p className="mt-1.5 text-meta text-mute">
              {result.cached || result.fallback_reason ? "Saved proposal" : "Proposed live"} in {(result.elapsed_ms / 1000).toFixed(0)} s, choosing among {result.candidates.acr.length} ACR
              scenarios and {result.candidates.uw.length} UW protocols.
            </p>
          )}
        </div>
      )}
    </div>
    </BorderBeam>
  );

  const fallback = result?.fallback_reason && !live && (
    <p className="flex shrink-0 items-start gap-2.5 border-t border-rule bg-panel px-4 py-2 sm:px-5" role="status">
      <Flag tone="warn" className="mt-0.5">Saved proposal</Flag>
      <span>The model could not be reached, so this is the proposal saved on {fmtDate(result.created_at.slice(0, 10))}. Contrast was re-checked on the current record.</span>
    </p>
  );

  const actions = (
    <div ref={bar} className={cx("-mt-px shrink-0 border-t-2 border-ink bg-sheet px-4 py-3 sm:px-5", (wide || !approved) && "sticky bottom-0 z-10")}>
      {error && (
        <div className="mb-2.5 flex flex-wrap items-center gap-3 font-medium text-ink" role="alert"><Flag tone="risk">Error</Flag>
          {error}
          {!rec && <Button size="sm" onClick={() => run(false)}>Try again</Button>}
        </div>
      )}
      {approved ? (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <ProtocolLabel brief={brief} approval={approved} />
          <div className="flex flex-[1_1_240px] items-center justify-between gap-6">
            <span className="flex flex-wrap items-center gap-2.5">
              {onNext && <Button variant="primary" size="lg" onClick={onNext} icon={<ArrowRight className="size-4" />}>Next order</Button>}
              {onSetup && approved.protocol && <Button size="lg" onClick={onSetup} icon={<MonitorCog className="size-4" />}>Scanner setup</Button>}
            </span>
            <Button variant="ghost" size="sm" icon={<Undo2 className="size-3.5" />} onClick={async () => {
              setError(null);
              try { await api.unapprove(id); onBriefChange({ ...brief, status: "pending", approval: null }); }
              catch (e) { setError(`Could not undo the approval: ${(e as Error).message}`); }
            }}>Undo approval</Button>
          </div>
        </div>
      ) : (
        <>
          {mustAck && !unclear && <div className="mb-2.5"><ReviewAck risks={risks} gaps={gaps} checked={ack} onChange={(v) => { setAck(v); setError(null); }} /></div>}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
            <Button variant="primary" size="lg" loading={approving} disabled={!rec || !!live || unclear || (mustAck && !ack)}
              title={unclear ? "Nothing was proposed. Use Edit to choose a protocol yourself." : mustAck && !ack ? "Tick the review box first" : undefined}
              onClick={() => rec && approve({ exam: change && best ? best.procedure : brief.order.text, protocolId: rec.protocol.value?.id ?? null, note: "", ack })} icon={<Check className="size-4" strokeWidth={3} />}>
              {change ? "Approve with exam change" : "Approve protocol"}
            </Button>
            <Button size="lg" disabled={!rec || !!live} onClick={() => setEditOpen(true)} icon={<Pencil className="size-3.5" />}>Edit</Button>
            <span className="ml-auto hidden text-right text-meta text-mute sm:block">
              {unclear ? "Nothing to approve yet. Ask which exam is meant, or use Edit to choose a protocol and say why."
                : rec && change && best
                ? <>Approving changes the order to <ExamName text={best.procedure} />. Edit to keep it as written.</>
                : "Decision support. Approving writes the protocol to the order in FHIR."}
            </span>
          </div>
        </>
      )}
    </div>
  );

  // choosing an answer opens its evidence under that row; on a short screen, bring enough of it into view to read
  const toggle = (n: number) => {
    const next = open === n ? null : n;
    setOpen(next);
    if (next == null) return;
    requestAnimationFrame(() => {
      // the panel scrolls on its own, except on a phone, where the whole plugin is the scroller
      const panel = root.current?.parentElement, region = document.getElementById("answer-evidence");
      const scroller = panel && panel.scrollHeight > panel.clientHeight + 1 ? panel : panel?.closest("aside");
      if (!scroller || !region) return;
      const s = scroller.getBoundingClientRect(), r = region.getBoundingClientRect();
      const showing = s.bottom - (bar.current?.offsetHeight ?? 0) - r.top;
      if (showing < 240) scroller.scrollBy({ top: Math.min(240 - showing, r.top - s.top), behavior: "smooth" });
    });
  };
  const body = open ? details(open) : null;
  const list = (
    <div className="flex-1 border-t-2 border-ink">
      {rows.map((row, i) => (
        <AnswerRow key={i} n={i + 1} row={row} wide={wide} open={open === i + 1 && body != null} onToggle={details(i + 1) != null ? () => toggle(i + 1) : null}>
          <div id="answer-evidence" role="region" aria-label={`Evidence: ${QUESTIONS[i].q}`}
            className={cx("fade border-b border-rule", wide ? "grid grid-cols-[minmax(0,1fr)_minmax(0,0.86fr)]" : "px-4 py-3.5 sm:px-5")}>
            {wide ? (
              <>
                <div className="min-w-0 px-5 py-4">{body}</div>
                <aside aria-label="Cited page" className="min-w-0 border-l border-rule bg-sunk">
                  <div className="sticky top-0 px-5 py-4">
                    {pane ? <SourceView req={pane} passage={pane.passageId ? passages[pane.passageId] : undefined} /> : <p className="text-mute">Choose a citation to see its page here.</p>}
                  </div>
                </aside>
              </>
            ) : body}
          </div>
        </AnswerRow>
      ))}
    </div>
  );

  return (
    <div ref={root} className="flex min-h-full flex-col">
      {status}
      {fallback}
      {wide ? <SourceContext.Provider value={setPane}>{list}</SourceContext.Provider> : list}
      {actions}
      {result && <EditSheet open={editOpen} onClose={() => setEditOpen(false)} brief={brief} result={result} onApprove={approve} busy={approving} refused={refused} />}
    </div>
  );
}
