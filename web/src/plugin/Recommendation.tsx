// Live protocoling for one order: three plain answers that fill in as the model decides,
// each expandable to its evidence. Starts on its own when the plugin opens.
import { AlertTriangle, Check, ChevronDown, CircleCheck, Loader2, Minus, OctagonAlert, Pencil, RotateCcw, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  api, streamRecommendation, type AcrBrief, type Brief, type ContrastDecision, type Partial, type Phase, type ProtocolRef, type RecResult,
} from "../api";
import { AGENT, fmtDate, type Tone } from "../format";
import { ContrastDetails, ExamDetails, ProtocolDetails, RatingPill } from "../Parts";
import { Badge, Button, Label, Sheet, cx } from "../ui";

type RowStatus = Tone | "pending" | "running";

const ICON: Record<string, ReactNode> = {
  ok: <CircleCheck className="size-5 text-ok" aria-label="OK" />,
  warn: <AlertTriangle className="size-5 text-warn" aria-label="Needs attention" />,
  risk: <OctagonAlert className="size-5 text-risk" aria-label="High risk" />,
  neutral: <Minus className="size-5 text-subtle" aria-hidden />,
  info: <Minus className="size-5 text-subtle" aria-hidden />,
  accent: <CircleCheck className="size-5 text-accent" aria-hidden />,
  pending: <span className="grid size-5 place-items-center"><span className="size-2 rounded-full bg-line-strong" /></span>,
  running: <Loader2 className="size-5 animate-spin text-accent" aria-label="Working" />,
};

function Row({
  n, question, source, status, answer, detail, children, open, onToggle, fresh,
}: {
  n: number; question: string; source: string; status: RowStatus; answer: ReactNode; detail?: ReactNode;
  children?: ReactNode; open: boolean; onToggle: () => void; fresh?: boolean;
}) {
  const canOpen = !!children;
  return (
    <div className={cx("border-t border-line first:border-t-0", open && "bg-white/[0.015]")}>
      <button
        onClick={canOpen ? onToggle : undefined}
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        className={cx("flex w-full items-start gap-3 px-4 py-4 text-left sm:px-5", canOpen && "cursor-pointer hover:bg-white/[0.02]")}
      >
        <span className="mt-0.5 shrink-0">{ICON[status]}</span>
        <span className={cx("min-w-0 flex-1", fresh && "fade")}>
          <span className="flex flex-wrap items-baseline gap-x-2 text-[11.5px] text-subtle">
            <span className="font-medium uppercase tracking-[0.08em]">{n} · {question}</span>
            <span>{source}</span>
          </span>
          <span className="mt-1 block text-[15.5px] font-semibold leading-snug tracking-[-0.01em] text-fg">{answer}</span>
          {detail && <span className="mt-1 block text-[13px] leading-relaxed text-muted">{detail}</span>}
        </span>
        {canOpen && (
          <span className="mt-1 flex shrink-0 items-center gap-1 text-[12px] text-subtle">
            {open ? "Hide" : "Evidence"}
            <ChevronDown className={cx("size-4 transition-transform duration-200", open && "rotate-180")} aria-hidden />
          </span>
        )}
      </button>
      {open && children && <div className="fade px-4 pb-5 pl-[48px] sm:px-5 sm:pl-[52px]">{children}</div>}
    </div>
  );
}

export function contrastAnswer(d: ContrastDecision): { status: Tone; answer: string } {
  if (d.agent === "none") return { status: "ok", answer: "No IV contrast for this CT" };
  switch (d.decision) {
    case "ok": return { status: "ok", answer: "Give IV contrast" };
    case "precautions": return { status: "warn", answer: "Give IV contrast, with precautions" };
    case "needs_data": return { status: "warn", answer: "Get a current eGFR before contrast" };
    case "high_risk": return { status: "risk", answer: "High risk: prophylaxis or a non-contrast CT" };
    default: return { status: "neutral", answer: AGENT[d.agent] };
  }
}

export function topReason(d: ContrastDecision): string | undefined {
  const order = { stop: 0, caution: 1, info: 2 } as const;
  return [...d.hits].sort((a, b) => order[a.severity] - order[b.severity])[0]?.message;
}

const STEP: Record<string, string> = {
  patient: "Reading the record",
  contrast: "Applying contrast rules",
  candidates: "Searching ACR and UW sources",
  model: "Deciding",
  validate: "Checking quotes",
};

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
  if (phases.some((p) => p.delay_seconds != null)) return phases.map((p) => (p.delay_seconds != null ? `${short(p.name)} ${p.delay_seconds}s` : short(p.name))).join(" → ");
  return phases.map((p) => short(p.name)).join(" → ") + (agent === "none" ? "" : " (bolus-tracked)");
}

/* ---------------------------------------------------------------- edit sheet */

function EditSheet({ open, onClose, brief, result, onApprove, busy }: {
  open: boolean; onClose: () => void; brief: Brief; result: RecResult;
  onApprove: (v: { exam: string; protocolId: string | null; note: string }) => void; busy: boolean;
}) {
  const rec = result.recommendation;
  const exams = [
    ...(rec.exam.value ? [{ v: rec.exam.value.procedure, r: rec.exam.value.rating, tag: rec.change_suggested ? "Recommended" : "Best-rated CT" }] : []),
    ...(rec.exam.value?.procedure !== brief.order.text ? [{ v: brief.order.text, r: rec.ordered_rating.value?.rating ?? null, tag: "As ordered" }] : []),
  ];
  const protos = [rec.protocol.value, ...rec.protocol_alternatives].filter(Boolean) as ProtocolRef[];
  const [exam, setExam] = useState(rec.change_suggested && exams[0] ? exams[0].v : brief.order.text);
  const [proto, setProto] = useState<string | null>(protos[0]?.id ?? null);
  const [note, setNote] = useState("");
  const opt = (active: boolean) => cx("flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors", active ? "border-accent/50 bg-accent/[0.06]" : "border-line hover:bg-white/[0.03]");
  return (
    <Sheet open={open} onClose={onClose} title="Edit before approving"
      footer={<div className="flex justify-end"><Button variant="primary" loading={busy} onClick={() => onApprove({ exam, protocolId: proto, note })} icon={<Check className="size-4" />}>Approve</Button></div>}>
      <Label>CT exam</Label>
      <div className="mt-2 space-y-2">
        {exams.map((o) => (
          <label key={o.v} className={opt(exam === o.v)}>
            <input type="radio" name="exam" checked={exam === o.v} onChange={() => setExam(o.v)} className="accent-[#6ea8ff]" />
            <RatingPill r={o.r} size="sm" />
            <span className="flex-1 text-[14px]">{o.v}</span>
            <span className="text-[12px] text-muted">{o.tag}</span>
          </label>
        ))}
      </div>
      <Label className="mt-6">UW protocol</Label>
      <div className="mt-2 space-y-2">
        {protos.map((p) => (
          <label key={p.id} className={opt(proto === p.id)}>
            <input type="radio" name="proto" checked={proto === p.id} onChange={() => setProto(p.id)} className="accent-[#6ea8ff]" />
            <span className="flex-1 text-[14px]">{p.name}</span>
            <span className="num text-[12px] text-muted">#{p.ge_numbers.split("/")[0]}</span>
          </label>
        ))}
      </div>
      <label className="mt-6 block">
        <Label>Note to the technologist</Label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3}
          placeholder="Optional, e.g. confirm weight before choosing the dual-energy protocol."
          className="mt-2 w-full resize-none rounded-xl border border-line bg-white/[0.02] px-3.5 py-3 text-[14px] placeholder:text-subtle focus:border-accent/60 focus:outline-none" />
      </label>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- component */

export function Recommendation({
  brief, preContrast, cache, setCache, onBriefChange, onProtocol,
}: {
  brief: Brief;
  preContrast: ContrastDecision | null; // iodinated check from the chart, before any proposal
  cache: Map<string, RecResult>;
  setCache: (id: string, r: RecResult) => void;
  onBriefChange: (b: Brief) => void;
  onProtocol: (p: ProtocolRef | null) => void;
}) {
  const id = brief.order.order_id;
  const [result, setResult] = useState<RecResult | null>(cache.get(id) ?? null);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [why, setWhy] = useState(false);
  const cancel = useRef<(() => void) | null>(null);
  const [, tick] = useState(0);

  const run = useCallback((fresh: boolean) => {
    cancel.current?.();
    setError(null);
    setOpen(null);
    setResult(null);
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

  const approve = async (v: { exam: string; protocolId: string | null; note: string }) => {
    if (!result) return;
    const rec = result.recommendation;
    const p = [rec.protocol.value, ...rec.protocol_alternatives].find((x) => x?.id === v.protocolId) ?? null;
    const agent = v.exam === brief.order.text ? rec.contrast_ordered?.agent ?? rec.contrast.agent : rec.contrast.agent;
    setApproving(true);
    setError(null);
    try {
      const record = await api.approve(id, { exam: v.exam, protocol: p?.name ?? null, ge_numbers: p?.ge_numbers ?? null, contrast: agent, note: v.note || null, rationale: rec.rationale });
      onBriefChange({ ...brief, status: "approved", approval: record });
      setEditOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApproving(false);
    }
  };

  /* --- build the three rows from the final result, or from what has streamed so far --- */
  const rec = result?.recommendation;
  const ordered = rec ? rec.ordered_rating.value : live?.exam?.ordered ?? null;
  const best = rec ? rec.exam.value : live?.exam?.recommended ?? null;
  const scenarioRaw = rec ? rec.acr_variant.value : live?.exam?.variant ?? null;
  const scenario = scenarioRaw?.replace(/^Variant \d+:\s*/, "").replace(/^Adult\.\s*/, "");
  const contrast = rec ? rec.contrast : live?.exam?.contrast ?? null;
  const protocol = rec ? rec.protocol.value : live?.protocol ?? null;
  const phases = rec ? rec.phases.value ?? [] : live?.phases ?? null;
  const rationale = rec ? rec.rationale : live?.rationale ?? null;
  // decided by the server: one rule for the stream and the result
  const change = rec ? rec.change_suggested : !!live?.exam?.change;
  const same = rec ? rec.ordered_same_exam : !!live?.exam?.same;
  const covers = rec ? rec.order_covers_pick : !!live?.exam?.covers;

  const row1: { status: RowStatus; answer: ReactNode; detail?: ReactNode } = best
    ? change
      ? { status: "warn", answer: <>Change to {best.procedure}</>, detail: <>ACR rates it <b className="font-semibold text-fg-2">{best.rating}/9</b>{ordered ? `; the order is rated ${ordered.rating}/9` : "; the order isn't rated for this scenario"}. {scenario}</> }
      : ordered && same
        ? { status: "ok", answer: <>Keep the order: {ordered.procedure}</>, detail: <>ACR rates it {ordered.rating}/9. {scenario}</> }
        // the order is not exactly one rated row (several regions, added perfusion, a protocol-style name): it stays as written
        : { status: "ok", answer: <>Keep the order as written</>,
            detail: covers
              ? <>It includes {best.procedure}, which ACR rates <b className="font-semibold text-fg-2">{best.rating}/9</b>. {scenario}</>
              : <>ACR rates {(ordered ?? best).procedure} <b className="font-semibold text-fg-2">{(ordered ?? best).rating}/9</b>. {scenario}</> }
    : live?.exam ? { status: "neutral", answer: "No ACR scenario matches this indication", detail: "The exam as ordered is kept; check the choice yourself." }
    : live ? { status: "running", answer: live.step === "model" ? "Choosing the best-rated CT…" : "Finding the ACR scenario…" }
    : rec ? { status: "neutral", answer: "No ACR scenario matches this indication", detail: "The exam as ordered is kept; check the choice yourself." }
    : { status: "pending", answer: "Not started" };

  const pre = preContrast && brief.patient?.agent === "iodinated" ? preContrast : null;
  const c = contrast ? contrastAnswer(contrast) : pre ? contrastAnswer(pre) : null;
  const row2: { status: RowStatus; answer: ReactNode; detail?: ReactNode } = c
    ? { status: c.status, answer: c.answer, detail: contrast ? (contrast.agent === "none" ? "Kidney function and allergies don't limit a non-contrast CT." : topReason(contrast)) : <>For the exam as ordered. {topReason(pre!)}</> }
    : { status: live ? "running" : "pending", answer: "Checking kidneys and allergies…" };

  const row3: { status: RowStatus; answer: ReactNode; detail?: ReactNode } = protocol
    ? { status: rec && rec.protocol.status !== "supported" ? "warn" : rec ? "ok" : "accent", answer: protocol.name,
        detail: <>GE #{protocol.ge_numbers.split("/")[0]}{phases && phases.length ? <> · {phaseLine(phases, contrast?.agent ?? "iodinated")}</> : live ? " · reading the phases…" : ""}</> }
    : { status: live ? "running" : "pending", answer: live ? "Picking the UW protocol…" : "Not chosen yet" };

  const cited = rec ? [rec.acr_variant, rec.exam, rec.protocol, rec.phases, ...rec.settings].filter((f) => (Array.isArray(f.value) ? f.value.length > 0 : f.value != null)) : [];
  const unsupported = cited.filter((f) => f.status !== "supported").length;
  const checked = { all: cited.length, ok: cited.length - unsupported };
  const approved = brief.status === "approved" ? brief.approval : null;
  const secs = live ? ((Date.now() - live.started) / 1000).toFixed(0) : "0";
  const toggle = (n: number) => setOpen((o) => (o === n ? null : n));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-4 py-3 sm:px-5">
        {live ? (
          <span className="flex items-center gap-2 text-[12.5px] text-fg-2">
            <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-accent/70" /><span className="relative inline-flex size-2 rounded-full bg-accent" /></span>
            Protocoling live · <span className="num">{secs}s</span> · <span className="text-muted">{STEP[live.step] ?? "Working"}</span>
          </span>
        ) : rec ? (
          unsupported ? <Badge tone="risk">{unsupported} source{unsupported > 1 ? "s" : ""} not verified</Badge> : <Badge tone="accent"><Check className="size-3" /> Every source verified</Badge>
        ) : null}
        {rec && !live && (
          <button onClick={() => run(true)} className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-subtle hover:text-fg">
            <RotateCcw className="size-3.5" aria-hidden /> Re-run live
          </button>
        )}
      </div>

      {result?.fallback_reason && !live && (
        <p className="border-b border-warn/25 bg-warn/[0.06] px-4 py-2.5 text-[12.5px] leading-relaxed text-warn sm:px-5" role="status">
          The model could not be reached just now, so this is the proposal saved for this order on {fmtDate(result.created_at.slice(0, 10))}.
          The contrast decision was re-run on the current record. Use “Re-run live” to try again.
        </p>
      )}
      {result && !live && (
        <p className="border-b border-line px-4 py-2 text-[11.5px] leading-relaxed text-subtle sm:px-5">
          {result.cached || result.fallback_reason ? "Saved proposal, made" : "Proposed live"} in <span className="num">{(result.elapsed_ms / 1000).toFixed(0)} s</span> by <span className="num">{result.model}</span>, choosing among{" "}
          <span className="num">{result.candidates.acr.length}</span> ACR scenarios and <span className="num">{result.candidates.uw.length}</span> UW protocols found by search.
          Contrast by fixed rules. <span className="num">{checked.ok}/{checked.all}</span> quotes found on their cited page.
        </p>
      )}

      <Row n={1} question="Right exam?" source="ACR Appropriateness Criteria" {...row1} fresh={!!live?.exam} open={open === 1} onToggle={() => toggle(1)}>
        {rec && result && <ExamDetails result={result} />}
      </Row>
      <Row n={2} question="Contrast?" source="ACR Manual on Contrast Media" {...row2} open={open === 2} onToggle={() => toggle(2)}>
        {contrast ? (
          <ContrastDetails decision={contrast} orderedDiffers={rec?.contrast_ordered && rec.contrast_ordered.agent !== rec.contrast.agent
            ? `The exam as ordered ${rec.contrast_ordered.agent === "none" ? "was non-contrast" : "used IV contrast"}; this answer is for the recommended exam.` : null} />
        ) : pre ? <ContrastDetails decision={pre} /> : undefined}
      </Row>
      <Row n={3} question="Which protocol?" source="UW/GE CT Protocols v11" {...row3} fresh={!!live?.protocol} open={open === 3} onToggle={() => toggle(3)}>
        {rec && result && <ProtocolDetails result={result} />}
      </Row>

      <div className="border-t border-line px-4 py-4 sm:px-5">
        {rationale && (
          <div className="mb-4">
            <p className={cx("text-[13.5px] leading-relaxed text-fg-2", !why && !live && "line-clamp-3")}>
              <span className="mr-1.5 font-medium text-fg">Why:</span>{rationale}{live && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-accent/70" />}
            </p>
            {!live && <button onClick={() => setWhy((v) => !v)} className="mt-1 cursor-pointer text-[12px] text-subtle hover:text-fg">{why ? "Less" : "More"}</button>}
          </div>
        )}
        {live && !rationale && <p className="text-[13px] text-muted">The explanation will appear here as it is written.</p>}
        {rec && !live && (approved ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ok/30 bg-ok/[0.06] px-4 py-3">
            <CircleCheck className="size-5 text-ok" aria-hidden />
            <div className="min-w-0 flex-1 text-[13px]">
              <div className="font-medium">Approved: {approved.exam}</div>
              <div className="text-muted">{approved.fhir.ok ? <>Written to FHIR as <span className="num text-fg-2">{approved.fhir.service_request}</span></> : <span title={approved.fhir.error}>Saved in ProtocolIQ. The FHIR server did not accept the write, so the order there is unchanged.</span>}</div>
            </div>
            <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={async () => {
              setError(null);
              try { await api.unapprove(id); onBriefChange({ ...brief, status: "pending", approval: null }); }
              catch (e) { setError(`Could not undo the approval: ${(e as Error).message}`); }
            }}>Undo</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button variant="primary" loading={approving} onClick={() => approve({ exam: rec.change_suggested && rec.exam.value ? rec.exam.value.procedure : brief.order.text, protocolId: rec.protocol.value?.id ?? null, note: "" })} icon={<Check className="size-4" />}>
              Approve protocol
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)} icon={<Pencil className="size-3.5" />}>Edit</Button>
            <span className="text-[12px] text-subtle">Updates the order in FHIR.</span>
          </div>
        ))}
        {error && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-risk">
            {error}
            <Button size="sm" variant="outline" onClick={() => run(false)}>Try again</Button>
          </div>
        )}
      </div>

      {result && <EditSheet open={editOpen} onClose={() => setEditOpen(false)} brief={brief} result={result} onApprove={approve} busy={approving} />}
    </div>
  );
}
