// Evidence behind each of the three answers: the ACR rating table, the contrast rules that fired, and the
// UW protocol's phases and technique. Every value links to the page it was read from.
import { Info } from "lucide-react";
import { useState } from "react";
import type { AcrRow, ContrastDecision, Phase, RecResult, RuleHit } from "./api";
import { ExamName } from "./exam";
import { ratingTone, sourceLabel } from "./format";
import { CiteChip, Flag, Label, Tag, cx, useOpenSource } from "./ui";

/* ---------------------------------------------------------------- shared */

const FILL = { ok: "bg-ok", warn: "bg-warn", risk: "bg-risk", neutral: "bg-rule-strong", info: "bg-rule-strong", accent: "bg-guest" } as const;

/** ACR's 1 to 9 appropriateness rating as a nine-cell strip: 7-9 usually appropriate, 4-6 may be, 1-3 usually not. */
export function Rating({ r }: { r: number | null }) {
  const tone = ratingTone(r);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" role="img" aria-label={r == null ? "not rated" : `rated ${r} of 9`}>
      <span className="flex gap-px" aria-hidden>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => <span key={i} className={cx("h-3.5 w-[5px]", r != null && i <= r ? FILL[tone] : "bg-rule")} />)}
      </span>
      <b className="w-[1ch] text-center font-extrabold">{r ?? "–"}</b>
    </span>
  );
}

function Radiation({ rrl }: { rrl?: string | null }) {
  if (!rrl) return null;
  const n = (rrl.match(/☢/g) || []).length;
  return (
    <span className="hidden shrink-0 items-end gap-[2px] sm:flex" title={`Relative radiation level: ${rrl}`} role="img" aria-label={`radiation level ${n} of 5`}>
      {[0, 1, 2, 3, 4].map((i) => <span key={i} className={cx("w-[3px]", i < n ? "bg-ink-2" : "bg-rule")} style={{ height: 4 + i * 2 }} />)}
    </span>
  );
}

/* ---------------------------------------------------------------- 1. exam */

export function ExamDetails({ result }: { result: RecResult }) {
  const rec = result.recommendation;
  const open = useOpenSource();
  const [all, setAll] = useState(false);
  const rows = rec.acr_table;
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <div className="space-y-5">
      <div>
        <Label>ACR scenario</Label>
        <p className="mt-0.5 font-semibold">{rec.acr_topic.value ?? "No matching ACR topic"}</p>
        {rec.acr_variant.value && <p className="text-ink-2">{rec.acr_variant.value}</p>}
        <div className="mt-1.5"><CiteChip passageId={rec.acr_variant.citation_id} quote={rec.acr_variant.quote} status={rec.acr_variant.status} label="ACR rating table" /></div>
      </div>

      {rows.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between gap-3"><Label>CT options ACR rates for this scenario</Label><span className="text-meta text-mute">1 to 9 · radiation</span></div>
          <ul className="mt-1.5 border-t-2 border-ink">
            {shown.map((r: AcrRow) => (
              <li key={r.passage_id} className="border-b border-rule">
                <button onClick={() => open({ passageId: r.passage_id, quote: r.procedure, status: "supported", title: r.procedure })}
                  className={cx("flex w-full cursor-pointer items-center gap-3 px-1.5 py-2 text-left transition-colors hover:bg-hover", r.is_recommended && "bg-guest-soft")}>
                  <Rating r={r.rating} />
                  <span className="min-w-0 flex-1">
                    <ExamName text={r.procedure} className={cx("block leading-snug", (r.is_recommended || r.is_ordered) && "font-semibold")} />
                    <span className="block text-meta text-mute">{r.category}</span>
                  </span>
                  {r.is_ordered && <Flag tone="ink">Ordered</Flag>}
                  {r.is_recommended && <Flag tone="guest">Pick</Flag>}
                  <Radiation rrl={r.adult_rrl} />
                </button>
              </li>
            ))}
          </ul>
          {rows.length > 6 && (
            <button onClick={() => setAll(!all)} className="mt-2 cursor-pointer text-meta font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:decoration-ink">
              {all ? "Show fewer" : `Show all ${rows.length} CT options`}
            </button>
          )}
        </div>
      )}

      {rec.out_of_scope_note && (
        <p className="flex gap-2 rounded-ctl border border-rule bg-panel px-3 py-2.5 text-ink-2">
          <Info className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
          {rec.out_of_scope_note}
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- 2. contrast */


export function RuleList({ hits }: { hits: RuleHit[] }) {
  if (!hits.length) return <p className="text-mute">No rules apply.</p>;
  return (
    <ul className="border-t-2 border-ink">
      {hits.map((h) => {
        return (
          <li key={h.rule_id} className="flex gap-2.5 border-b border-rule py-2.5">
            <span className={cx("caps w-[108px] shrink-0 whitespace-nowrap pt-0.5 text-meta", h.severity === "info" && "text-mute")}>
              {h.severity === "stop" ? "High risk" : h.severity === "caution" ? "Needs attention" : "Note"}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cx("leading-snug", h.severity !== "info" && "font-semibold")}>{h.message}</p>
              <div className="mt-1">
                {h.citation_id ? (
                  <CiteChip passageId={h.citation_id} quote={h.quote} status="supported"
                    label={h.source?.replace("ACR Manual on Contrast Media (2026), ", "ACR Contrast Manual ") ?? "ACR Contrast Manual"} />
                ) : <span className="text-meta text-mute">{h.source ?? "No source"}</span>}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ContrastDetails({ decision, orderedDiffers }: { decision: ContrastDecision; orderedDiffers?: string | null }) {
  return (
    <div className="space-y-3">
      <Label>Rules that fired on this record</Label>
      {decision.agent === "none" ? (
        <p className="text-ink-2">This CT is done without IV contrast, so kidney function and contrast allergies don't limit it.</p>
      ) : <RuleList hits={decision.hits} />}
      {orderedDiffers && <p className="text-ink-2">{orderedDiffers}</p>}
      <p className="text-meta text-mute">Decided by fixed rules from the ACR Manual on Contrast Media (2026). The model does not decide contrast.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- 3. protocol */

export function PhaseTimeline({ phases }: { phases: Phase[] }) {
  const timed = phases.filter((p) => p.delay_seconds != null) as (Phase & { delay_seconds: number })[];
  if (!timed.length) return null;
  const max = Math.max(90, ...timed.map((p) => p.delay_seconds + 15));
  return (
    <div className="relative mb-1 mt-3 h-[74px] select-none" role="img" aria-label={`Scan timing: ${timed.map((p) => `${p.name} at ${p.delay_seconds} seconds`).join(", ")}`}>
      <div className="absolute inset-x-0 top-[40px] h-px bg-rule-strong" />
      <div className="absolute left-0 top-[37px] h-[7px] bg-guest" style={{ width: `${(30 / max) * 100}%` }} />
      <div className="absolute left-0 top-[52px] text-meta text-mute">Injection</div>
      {[30, 60, 90, 120, 150, 180].filter((t) => t < max).map((t) => (
        <div key={t} className="absolute top-[44px] -translate-x-1/2 text-meta text-mute" style={{ left: `${(t / max) * 100}%` }}>
          <div className="mx-auto mb-0.5 h-1.5 w-px bg-rule-strong" />
          {t} s
        </div>
      ))}
      {timed.map((p, i) => (
        <div key={i} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${(p.delay_seconds / max) * 100}%` }}>
          <div className="whitespace-nowrap bg-ink px-1.5 py-0.5 text-meta font-bold leading-4 text-white">{p.delay_seconds} s</div>
          <div className="mx-auto h-[14px] w-0.5 bg-ink" />
          <div className="mx-auto size-2.5 rounded-full border-2 border-ink bg-sheet" />
        </div>
      ))}
    </div>
  );
}

export function ProtocolDetails({ result }: { result: RecResult }) {
  const rec = result.recommendation;
  const proto = rec.protocol.value;
  const page = (id: string | null) => result.passages[id ?? ""]?.page;
  const phases = rec.phases.value ?? [];
  const [allSettings, setAllSettings] = useState(false);
  const settings = allSettings ? rec.settings : rec.settings.slice(0, 5);
  return (
    <div className="space-y-5">
      {proto && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="font-semibold">GE #{proto.ge_numbers}</span>
          <span className="text-ink-2">UW manual pp. {proto.first_page}–{proto.last_page}</span>
          <CiteChip passageId={rec.protocol.citation_id} quote={rec.protocol.quote} status={rec.protocol.status} label="When to use it" />
        </div>
      )}

      {phases.length > 0 && (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Label>Scan phases, in seconds after injection starts</Label>
            <CiteChip passageId={rec.phases.citation_id} quote={rec.phases.quote} status={rec.phases.status} label={sourceLabel(rec.phases.citation_id, page(rec.phases.citation_id))} />
          </div>
          <PhaseTimeline phases={phases} />
          <ol className="mt-2 border-t-2 border-ink">
            {phases.map((p, i) => (
              <li key={i} className="flex items-baseline gap-3 border-b border-rule py-1.5">
                <span className="w-10 shrink-0 text-right font-bold">{p.delay_seconds != null ? `${p.delay_seconds} s` : "–"}</span>
                <span className="min-w-0"><span className="font-semibold">{p.name}</span>{p.coverage && <span className="text-ink-2"> · {p.coverage}</span>}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {rec.settings.length > 0 && (
        <div>
          <Label>Technique</Label>
          <dl className="mt-1.5 border-t-2 border-ink">
            {settings.map((s, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 border-b border-rule py-2">
                <dt className="text-ink-2">{s.value.label}</dt>
                <dd className="min-w-0">
                  <span className="font-semibold">{s.value.value}</span>
                  <span className="ml-2 inline-block align-baseline"><CiteChip passageId={s.citation_id} quote={s.quote} status={s.status} label={sourceLabel(s.citation_id, page(s.citation_id))} /></span>
                </dd>
              </div>
            ))}
          </dl>
          {rec.settings.length > 5 && (
            <button onClick={() => setAllSettings(!allSettings)} className="mt-2 cursor-pointer text-meta font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:decoration-ink">
              {allSettings ? "Show fewer" : `Show all ${rec.settings.length} settings`}
            </button>
          )}
        </div>
      )}

      {rec.protocol_alternatives.length > 0 && (
        <div>
          <Label>Other UW protocols that matched</Label>
          <div className="mt-1.5 flex flex-wrap gap-1.5">{rec.protocol_alternatives.map((p) => <Tag key={p.id} className="h-6"><ExamName text={p.name} /></Tag>)}</div>
        </div>
      )}
    </div>
  );
}
