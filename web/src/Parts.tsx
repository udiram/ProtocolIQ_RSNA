// Evidence panels shown when an answer row is expanded.
import { CircleAlert, FlaskConical, Info, OctagonAlert, ScanLine } from "lucide-react";
import { useState } from "react";
import type { AcrRow, ContrastDecision, Phase, RecResult, RuleHit } from "./api";
import { ratingTone, sourceLabel, type Tone } from "./format";
import { Badge, CiteChip, Label, cx, useOpenSource } from "./ui";

/* ---------------------------------------------------------------- shared */

export function RatingPill({ r, size = "md" }: { r: number | null; size?: "sm" | "md" }) {
  const cls: Record<Tone, string> = {
    ok: "bg-ok/15 text-ok ring-ok/30",
    warn: "bg-warn/15 text-warn ring-warn/30",
    risk: "bg-risk/15 text-risk ring-risk/30",
    neutral: "bg-white/5 text-muted ring-white/10",
    info: "",
    accent: "",
  };
  return (
    <span
      className={cx(
        "num inline-grid shrink-0 place-items-center rounded-lg font-semibold ring-1 ring-inset",
        size === "md" ? "size-8 text-[14px]" : "size-6 text-[12px]",
        cls[ratingTone(r)],
      )}
      aria-label={r == null ? "not rated" : `rated ${r} of 9`}
    >
      {r ?? "–"}
    </span>
  );
}

function Radiation({ rrl }: { rrl?: string | null }) {
  if (!rrl) return null;
  const n = (rrl.match(/☢/g) || []).length;
  return (
    <span className="hidden shrink-0 gap-[3px] sm:flex" title={`Relative radiation level: ${rrl}`} aria-label={`radiation ${rrl}`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={cx("h-2.5 w-1 rounded-full", i < n ? "bg-warn/70" : "bg-white/10")} />
      ))}
    </span>
  );
}

/* ---------------------------------------------------------------- 1. exam */

export function ExamDetails({ result }: { result: RecResult }) {
  const rec = result.recommendation;
  const open = useOpenSource();
  const [all, setAll] = useState(false);
  const rows = rec.acr_table;
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <div className="space-y-4">
      <div>
        <Label>ACR scenario</Label>
        <p className="mt-1 text-[14px] leading-relaxed text-fg-2">
          {rec.acr_topic.value}
          {rec.acr_variant.value && <span className="text-muted"> · {rec.acr_variant.value}</span>}
        </p>
        <div className="mt-2">
          <CiteChip passageId={rec.acr_variant.citation_id} quote={rec.acr_variant.quote} status={rec.acr_variant.status} label="ACR source" />
        </div>
      </div>

      {rows.length > 0 && (
        <div>
          <Label>CT options ACR rates for this scenario (1–9)</Label>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {shown.map((r: AcrRow) => (
              <li key={r.passage_id}>
                <button
                  onClick={() => open({ passageId: r.passage_id, quote: r.procedure, status: "supported", title: r.procedure })}
                  className={cx("flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]", r.is_recommended && "bg-accent/[0.06]")}
                >
                  <RatingPill r={r.rating} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] leading-snug text-fg-2">{r.procedure}</span>
                    <span className="block text-[12px] text-subtle">{r.category}</span>
                  </span>
                  {r.is_ordered && <Badge tone="neutral">Ordered</Badge>}
                  {r.is_recommended && <Badge tone="accent">Pick</Badge>}
                  <Radiation rrl={r.adult_rrl} />
                </button>
              </li>
            ))}
          </ul>
          {rows.length > 5 && (
            <button onClick={() => setAll(!all)} className="mt-2 cursor-pointer text-[13px] text-muted hover:text-fg">
              {all ? "Show fewer" : `Show all ${rows.length} CT options`}
            </button>
          )}
        </div>
      )}

      {rec.out_of_scope_note && (
        <p className="flex gap-2 rounded-xl border border-line bg-white/[0.02] px-3 py-2.5 text-[13px] text-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          {rec.out_of_scope_note}
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- 2. contrast */

const SEV_ICON = { info: Info, caution: CircleAlert, stop: OctagonAlert };
const SEV_TONE = { info: "text-info", caution: "text-warn", stop: "text-risk" };

export function RuleList({ hits }: { hits: RuleHit[] }) {
  if (!hits.length) return <p className="text-[14px] text-muted">No rules apply.</p>;
  return (
    <ul className="space-y-3">
      {hits.map((h) => {
        const Icon = SEV_ICON[h.severity];
        return (
          <li key={h.rule_id} className="flex gap-3">
            <Icon className={cx("mt-0.5 size-4 shrink-0", SEV_TONE[h.severity])} aria-label={h.severity} />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] leading-relaxed text-fg-2">{h.message}</p>
              <div className="mt-1.5">
                {h.citation_id ? (
                  <CiteChip
                    passageId={h.citation_id}
                    quote={h.quote}
                    status="supported"
                    label={h.source?.replace("ACR Manual on Contrast Media (2026), ", "ACR Contrast Manual ") ?? "ACR Contrast Manual"}
                  />
                ) : (
                  <Badge tone="neutral">{h.source ?? "No source"}</Badge>
                )}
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
    <div className="space-y-4">
      {decision.agent === "none" ? (
        <p className="text-[14px] text-fg-2">This CT is done without IV contrast, so kidney function and contrast allergies don't limit it.</p>
      ) : (
        <RuleList hits={decision.hits} />
      )}
      {orderedDiffers && <p className="text-[13px] text-muted">{orderedDiffers}</p>}
      <p className="text-[12px] text-subtle">Decided by fixed rules from the ACR Manual on Contrast Media (2026). The AI does not decide contrast.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- 3. protocol */

export function PhaseTimeline({ phases }: { phases: Phase[] }) {
  const timed = phases.filter((p) => p.delay_seconds != null) as (Phase & { delay_seconds: number })[];
  if (!timed.length) return null;
  const max = Math.max(90, ...timed.map((p) => p.delay_seconds + 15));
  return (
    <div className="relative mb-1 mt-3 h-[78px] select-none" role="img" aria-label={`Scan timing: ${timed.map((p) => `${p.name} at ${p.delay_seconds} seconds`).join(", ")}`}>
      <div className="absolute inset-x-0 top-[42px] h-px bg-line-strong" />
      <div className="absolute left-0 top-[37px] h-2.5 rounded-full bg-gradient-to-r from-accent/80 to-accent/15" style={{ width: `${(30 / max) * 100}%` }} />
      <div className="absolute left-0 top-[56px] text-[11px] text-subtle">Injection</div>
      {[30, 60, 90, 120, 150, 180].filter((t) => t < max).map((t) => (
        <div key={t} className="num absolute top-[46px] -translate-x-1/2 text-[10.5px] text-subtle/70" style={{ left: `${(t / max) * 100}%` }}>
          <div className="mx-auto mb-0.5 h-1.5 w-px bg-line-strong" />
          {t}s
        </div>
      ))}
      {timed.map((p, i) => (
        <div key={i} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${(p.delay_seconds / max) * 100}%` }}>
          <div className="num whitespace-nowrap rounded-full bg-accent/15 px-2 py-0.5 text-[12px] font-semibold text-accent ring-1 ring-accent/30">{p.delay_seconds}s</div>
          <div className="mx-auto mt-1 h-[12px] w-0.5 rounded bg-accent" />
          <div className="mx-auto size-2.5 rounded-full bg-accent ring-4 ring-accent/20" />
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
  return (
    <div className="space-y-5">
      {proto && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
          <span className="num">GE #{proto.ge_numbers}</span>
          <span>UW manual pp. {proto.first_page}–{proto.last_page}</span>
          <CiteChip passageId={rec.protocol.citation_id} quote={rec.protocol.quote} status={rec.protocol.status} label="When to use it" />
        </div>
      )}

      {phases.length > 0 && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>Scan phases · seconds after injection starts</Label>
            <CiteChip passageId={rec.phases.citation_id} quote={rec.phases.quote} status={rec.phases.status} label={sourceLabel(rec.phases.citation_id, page(rec.phases.citation_id))} />
          </div>
          <PhaseTimeline phases={phases} />
          <ol className="mt-2 space-y-1.5">
            {phases.map((p, i) => (
              <li key={i} className="flex items-baseline gap-3 text-[13.5px]">
                <span className="num w-10 shrink-0 text-right text-fg-2">{p.delay_seconds != null ? `${p.delay_seconds}s` : "—"}</span>
                <span className="min-w-0">
                  <span className="text-fg">{p.name}</span>
                  {p.coverage && <span className="text-muted"> · {p.coverage}</span>}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {rec.settings.length > 0 && (
        <div>
          <Label>Technique</Label>
          <dl className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {rec.settings.map((s, i) => (
              <div key={i} className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <dt className="flex w-40 shrink-0 items-center gap-1.5 text-[12.5px] text-subtle">
                  <FlaskConical className="size-3.5" aria-hidden />
                  {s.value.label}
                </dt>
                <dd className="min-w-0 flex-1 text-[13.5px] text-fg">{s.value.value}</dd>
                <CiteChip passageId={s.citation_id} quote={s.quote} status={s.status} label={sourceLabel(s.citation_id, page(s.citation_id))} />
              </div>
            ))}
          </dl>
        </div>
      )}

      {rec.protocol_alternatives.length > 0 && (
        <div>
          <Label>Other UW protocols that matched</Label>
          <div className="mt-2 flex flex-wrap gap-2">
            {rec.protocol_alternatives.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12.5px] text-muted">
                <ScanLine className="size-3.5" aria-hidden />
                {p.name}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
