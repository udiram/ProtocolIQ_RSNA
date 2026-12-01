// The patient chart of the demo EHR ("Cedar EHR"). Neutral chrome; ProtocolIQ appears only where the
// plugin acts: the CDS card while ordering, and the "ProtocolIQ" buttons on CT orders.
import { Activity, AlertTriangle, ClipboardList, Images, Pill, Plus, Sparkles, Stethoscope, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Brief, type CdsCard, type LabPoint, type PatientResponse } from "../api";
import { ageFrom, daysSince, egfrTone, fmtAge, fmtDate, initials, shortId, type Tone } from "../format";
import { Badge, Button, Card, Label, Skeleton, cx } from "../ui";
import { ImagingBrowser } from "../viewer/Browser";
import { Chat } from "../chat/Chat";
import type { Passage } from "../api";

export type ChartTab = "summary" | "results" | "imaging" | "orders" | "ask";
const TEXT: Record<Tone, string> = { ok: "text-ok", warn: "text-warn", risk: "text-risk", info: "text-fg", neutral: "text-fg", accent: "text-accent" };

const clean = (s: string) => s.replace(/\s*\((disorder|finding|substance|procedure|situation)\)/, "");
/** Problems that change how a CT is protocoled (contrast risk, indication, follow-up) are listed first. */
const MATTERS = /kidney|renal|nephro|dialysis|diabet|cancer|carcinoma|neoplasm|malignan|tumou?r|lymphoma|leukemia|myeloma|metasta|heart failure|transplant|fibrillation|aneurysm|embol|thrombos|stroke|cirrhosis|pancrea|sickle|thyroid/i;

/* ================================================================ banner */

export function PriorityTag({ priority }: { priority?: string | null }) {
  if (!priority || priority === "routine") return null;
  return <Badge tone={priority === "stat" ? "risk" : "warn"} className="px-2 py-0 text-[10.5px] uppercase tracking-wide">{priority}</Badge>;
}

export function OrderMeta({ b }: { b: Brief }) {
  const bits = [b.order.setting, b.order.requester].filter(Boolean);
  if (!bits.length && !b.order.priority) return null;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-subtle">
      <PriorityTag priority={b.order.priority} />
      {bits.join(" · ")}
    </div>
  );
}

export function Banner({ data }: { data: PatientResponse }) {
  const p = data.patient;
  const age = ageFrom(p.birth_date);
  const egfrDays = daysSince(p.egfr?.date);
  const contrastAllergy = p.allergies.find((a) => a.is_iodinated_contrast);
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line bg-panel px-5 py-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-11 shrink-0 place-items-center rounded-full bg-raised text-[14px] font-semibold text-fg-2 ring-1 ring-line-strong">
          {initials(p.display_name || p.name)}
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em]">{p.display_name || p.name}</h1>
          <div className="text-[12.5px] text-muted">
            {age != null ? `${age} y` : "age ?"} · {p.sex ?? "sex ?"} · DOB {p.birth_date ?? "?"} · <span className="num text-subtle" title={p.mrn ?? p.patient_id}>MRN {shortId(p.mrn ?? p.patient_id)}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={contrastAllergy ? "risk" : "neutral"}>
          {contrastAllergy ? <><AlertTriangle className="size-3" /> Contrast allergy</> : `Allergies: ${p.allergies.length || "none"}`}
        </Badge>
        <Badge tone={egfrTone(p.egfr)}>
          eGFR {p.egfr ? <span className="num">{p.egfr.value.toFixed(0)}</span> : "—"}
          {p.egfr && <span className="opacity-75">· {fmtAge(egfrDays)}</span>}
        </Badge>
        {p.weight_kg != null && (
          <Badge tone="neutral">
            <span className="num">{Math.round(p.weight_kg / 0.45359237)} lb</span>
            <span className="opacity-75">· {p.weight_kg} kg{p.bmi ? ` · BMI ${p.bmi}` : ""}</span>
          </Badge>
        )}
        {p.on_metformin && <Badge tone="warn">Metformin</Badge>}
        {p.on_dialysis && <Badge tone="risk">Dialysis</Badge>}
        {p.has_acute_kidney_injury && <Badge tone="risk">AKI</Badge>}
      </div>
    </div>
  );
}

/* ================================================================ small charts */

function LineChart({ points, unit, bands }: { points: LabPoint[]; unit: string; bands?: { at: number; label: string; tone: Tone }[] }) {
  if (points.length < 2) return <p className="text-[13px] text-muted">{points.length ? "Only one result on record." : "No results on record."}</p>;
  const w = 560, h = 160, pad = { l: 34, r: 12, t: 12, b: 22 };
  const xs = points.map((p) => new Date(p.date).getTime());
  const ys = points.map((p) => p.value);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(0, ...ys), y1 = Math.max(...ys, ...(bands ?? []).map((b) => b.at)) * 1.1;
  const X = (t: number) => pad.l + ((t - x0) / Math.max(1, x1 - x0)) * (w - pad.l - pad.r);
  const Y = (v: number) => h - pad.b - ((v - y0) / Math.max(1e-6, y1 - y0)) * (h - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(p.value).toFixed(1)}`).join("");
  const stroke = { ok: "#3ecf8e", warn: "#f2b544", risk: "#f26b6b", neutral: "#9a9daa", info: "#9a9daa", accent: "#6ea8ff" };
  const last = points.at(-1)!;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label={`${points.length} results from ${points[0].date} to ${last.date}; latest ${last.value} ${unit}`}>
      {bands?.map((b) => (
        <g key={b.at}>
          <line x1={pad.l} x2={w - pad.r} y1={Y(b.at)} y2={Y(b.at)} stroke={stroke[b.tone]} strokeOpacity=".5" strokeDasharray="4 4" />
          <text x={pad.l + 4} y={Y(b.at) - 4} fontSize="10" fill={stroke[b.tone]}>{b.label}</text>
        </g>
      ))}
      <line x1={pad.l} x2={w - pad.r} y1={h - pad.b} y2={h - pad.b} stroke="#343641" />
      <text x={pad.l - 6} y={Y(y1 / 1.1)} textAnchor="end" fontSize="10" fill="#8a8d99">{Math.round(y1 / 1.1)}</text>
      <text x={pad.l - 6} y={h - pad.b} textAnchor="end" fontSize="10" fill="#8a8d99">{Math.round(y0)}</text>
      <text x={pad.l} y={h - 6} fontSize="10" fill="#8a8d99">{points[0].date.slice(0, 7)}</text>
      <text x={w - pad.r} y={h - 6} textAnchor="end" fontSize="10" fill="#8a8d99">{last.date.slice(0, 7)}</text>
      <path d={d} fill="none" stroke="#c8cbd4" strokeWidth="1.6" />
      {points.map((p, i) => <circle key={i} cx={X(xs[i])} cy={Y(p.value)} r={i === points.length - 1 ? 3.5 : 2} fill={i === points.length - 1 ? "#eceef3" : "#9a9daa"} />)}
    </svg>
  );
}

/* ================================================================ tabs */

function Panel({ title, icon, children, action }: { title: string; icon: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="text-subtle">{icon}</span>
        <h3 className="text-[13px] font-semibold tracking-tight">{title}</h3>
        <span className="ml-auto">{action}</span>
      </div>
      <div className="p-4">{children}</div>
    </Card>
  );
}

function OrderStatus({ b }: { b: Brief }) {
  return b.status === "approved" ? <Badge tone="ok" dot>Protocoled</Badge> : <Badge tone="warn" dot>Awaiting protocol</Badge>;
}

function Summary({ data, labs, orders, onOpenOrder, onTab }: {
  data: PatientResponse; labs: { egfr: LabPoint[]; creatinine: LabPoint[] } | null; orders: Brief[];
  onOpenOrder: (oid: string) => void; onTab: (t: ChartTab) => void;
}) {
  const p = data.patient;
  const problems = useMemo(() => {
    const seen = new Set<string>();
    return [...p.conditions]
      .filter((c) => /\(disorder\)/.test(c.display) || !/\((finding|situation)\)/.test(c.display))
      .sort((a, b) => Number(MATTERS.test(b.display)) - Number(MATTERS.test(a.display)) || (b.date ?? "").localeCompare(a.date ?? ""))
      .filter((c) => { const k = clean(c.display); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 10);
  }, [p.conditions]);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Open CT orders" icon={<ClipboardList className="size-4" />} action={<button onClick={() => onTab("orders")} className="cursor-pointer text-[12px] text-muted hover:text-fg">All orders</button>}>
        {orders.length ? (
          <ul className="divide-y divide-line">
            {orders.map((b) => (
              <li key={b.order.order_id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="truncate text-[13.5px] font-medium">{b.order.text}</span><PriorityTag priority={b.order.priority} /></div>
                  <div className="truncate text-[12px] text-muted">{b.order.reason}</div>
                </div>
                <OrderStatus b={b} />
                <ProtocolIQButton onClick={() => onOpenOrder(b.order.order_id)} />
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-muted">No CT orders.</p>}
      </Panel>
      <Panel title="Kidney function" icon={<Activity className="size-4" />} action={<button onClick={() => onTab("results")} className="cursor-pointer text-[12px] text-muted hover:text-fg">Results</button>}>
        <div className="flex items-baseline gap-6">
          <div>
            <Label>Latest eGFR</Label>
            <div className={cx("num text-[26px] font-semibold leading-tight", TEXT[egfrTone(p.egfr)])}>{p.egfr ? p.egfr.value.toFixed(0) : "—"}</div>
            <div className="text-[12px] text-muted">{p.egfr ? `${fmtDate(p.egfr.date)} · ${fmtAge(daysSince(p.egfr.date))}` : "none on record"}</div>
          </div>
          <div>
            <Label>Creatinine</Label>
            <div className="num text-[26px] font-semibold leading-tight">{p.creatinine ? p.creatinine.value.toFixed(2) : "—"}</div>
            <div className="text-[12px] text-muted">{p.creatinine ? `${p.creatinine.unit ?? "mg/dL"} · ${fmtDate(p.creatinine.date)}` : ""}</div>
          </div>
        </div>
        <div className="mt-3">{labs ? <LineChart points={labs.egfr} unit="mL/min" bands={[{ at: 45, label: "45", tone: "warn" }, { at: 30, label: "30", tone: "risk" }]} /> : <Skeleton className="h-28" />}</div>
      </Panel>
      <Panel title="Problems" icon={<Stethoscope className="size-4" />} action={<span className="text-[11.5px] text-subtle">Relevant to CT first</span>}>
        {problems.length ? (
          <ul className="space-y-1.5">{problems.map((c) => (
            <li key={c.display} className="flex items-baseline justify-between gap-3 text-[13.5px]">
              <span className={MATTERS.test(c.display) ? "text-fg" : "text-muted"}>{clean(c.display)}</span><span className="num shrink-0 text-[11.5px] text-subtle">{c.date ?? ""}</span>
            </li>
          ))}</ul>
        ) : <p className="text-[13px] text-muted">None recorded.</p>}
      </Panel>
      <Panel title="Medications & allergies" icon={<Pill className="size-4" />}>
        <Label>Allergies</Label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {p.allergies.length ? p.allergies.map((a) => (
            <Badge key={a.substance} tone={a.is_iodinated_contrast ? "risk" : "neutral"}>
              {clean(a.substance)}{a.reaction_severity ? ` · ${a.reaction_severity}` : ""}
            </Badge>
          )) : <span className="text-[13px] text-muted">None recorded</span>}
        </div>
        <Label className="mt-4">Active medications</Label>
        <ul className="mt-1.5 space-y-1 text-[13px] text-fg-2">
          {p.medications.slice(0, 8).map((m) => <li key={m.display} className="truncate">{m.display}</li>)}
          {!p.medications.length && <li className="text-muted">None active</li>}
        </ul>
      </Panel>
      <div className="xl:col-span-2">
        <Panel title="Recent imaging" icon={<Images className="size-4" />} action={<button onClick={() => onTab("imaging")} className="cursor-pointer text-[12px] text-muted hover:text-fg">Imaging</button>}>
          <ImagingBrowser pid={p.patient_id} patientName={p.display_name || p.name} compact />
        </Panel>
      </div>
    </div>
  );
}

function Results({ labs }: { labs: { egfr: LabPoint[]; creatinine: LabPoint[] } | null }) {
  if (!labs) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="eGFR (mL/min/1.73m²)" icon={<Activity className="size-4" />}>
        <LineChart points={labs.egfr} unit="mL/min" bands={[{ at: 45, label: "45", tone: "warn" }, { at: 30, label: "30 · contrast risk", tone: "risk" }]} />
      </Panel>
      <Panel title="Creatinine (mg/dL)" icon={<Activity className="size-4" />}>
        <LineChart points={labs.creatinine} unit="mg/dL" />
      </Panel>
      <div className="xl:col-span-2">
        <Panel title="All kidney results" icon={<ClipboardList className="size-4" />}>
          <div className="scroll-thin max-h-72 overflow-y-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-subtle"><th className="pb-2 font-medium">Date</th><th className="pb-2 font-medium">Test</th><th className="pb-2 text-right font-medium">Value</th></tr></thead>
              <tbody>
                {[...labs.egfr.map((x) => ({ ...x, t: "eGFR" })), ...labs.creatinine.map((x) => ({ ...x, t: "Creatinine" }))]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="num py-1.5 text-muted">{r.date}</td><td className="py-1.5">{r.t}</td>
                      <td className={cx("num py-1.5 text-right", r.t === "eGFR" && TEXT[egfrTone({ value: r.value })])}>{r.value}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Imaging({ data }: { data: PatientResponse }) {
  const p = data.patient;
  return (
    <div className="space-y-4">
      <ImagingBrowser pid={p.patient_id} patientName={p.display_name || p.name} />
      <Panel title="Imaging history (FHIR ImagingStudy)" icon={<ClipboardList className="size-4" />}>
        {p.prior_imaging.length ? (
          <ul className="divide-y divide-line text-[13px]">
            {p.prior_imaging.map((s, i) => (
              <li key={i} className="flex items-baseline gap-3 py-2">
                <span className="num w-24 shrink-0 text-subtle">{s.date}</span>
                <span className="num w-10 shrink-0 text-muted">{s.modality}</span>
                <span className="text-fg-2">{clean(s.description)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-[13px] text-muted">No prior imaging on record.</p>}
      </Panel>
    </div>
  );
}

/* ================================================================ orders + composer */

export function ProtocolIQButton({ onClick, label = "ProtocolIQ" }: { onClick: () => void; label?: string }) {
  return (
    <button onClick={onClick}
      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-accent/10 px-3 text-[12.5px] font-medium text-accent ring-1 ring-inset ring-accent/35 transition-colors hover:bg-accent/20">
      <Sparkles className="size-3.5" aria-hidden /> {label}
    </button>
  );
}

const CT_CATALOG = [
  "CT head without IV contrast", "CTA head and neck with IV contrast", "CT neck with IV contrast",
  "CT chest without IV contrast", "CT chest with IV contrast", "CTA chest (pulmonary embolism) with IV contrast",
  "CT chest abdomen and pelvis with IV contrast", "CT abdomen and pelvis with IV contrast", "CT abdomen and pelvis without IV contrast",
  "CT abdomen with IV contrast multiphase", "CTA abdomen and pelvis with IV contrast", "CT abdomen and pelvis without and with IV contrast",
];

function md(text: string): ReactNode {
  // tiny renderer for CDS card detail: **bold**, _italic_, "- " bullets
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((part, i) =>
    part.startsWith("**") ? <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>
      : part.startsWith("_") && part.endsWith("_") ? <em key={i} className="not-italic text-subtle">{part.slice(1, -1)}</em> : part);
  return text.split("\n").map((l, i) => l.startsWith("- ")
    ? <li key={i} className="ml-4 list-disc">{inline(l.slice(2))}</li>
    : <p key={i}>{inline(l)}</p>);
}

function CdsCardView({ card, onApply }: { card: CdsCard; onApply: (exam: string) => void }) {
  const stripe = card.indicator === "critical" ? "bg-risk" : card.indicator === "warning" ? "bg-warn" : "bg-line-strong";
  const [more, setMore] = useState(false);
  return (
    <div className="fade relative overflow-hidden rounded-xl border border-accent/35 bg-accent/[0.04]">
      <span className={cx("absolute inset-y-0 left-0 w-1", stripe)} aria-hidden />
      <div className="py-3 pl-5 pr-4">
        <div className="flex items-center gap-2 text-[11.5px] text-accent">
          <Sparkles className="size-3.5" aria-hidden /> ProtocolIQ · CDS Hooks <span className="text-subtle">order-select</span>
        </div>
        <p className="mt-1 text-[14px] font-medium leading-snug">{card.extension?.protocoliq?.summary ?? card.summary}</p>
        {more && <div className="mt-2 space-y-1 text-[12.5px] leading-relaxed text-fg-2">{md(card.detail)}</div>}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {card.suggestions?.map((s) => {
            const exam = s.actions[0]?.resource?.code?.text;
            return exam ? <Button key={s.uuid} size="sm" variant="outline" onClick={() => onApply(exam)}>{s.label}</Button> : null;
          })}
          <button onClick={() => setMore((v) => !v)} className="cursor-pointer text-[12px] text-muted hover:text-fg">{more ? "Less" : "Details"}</button>
        </div>
      </div>
    </div>
  );
}

function Composer({ pid, onClose, onSigned }: { pid: string; onClose: () => void; onSigned: (b: Brief) => void }) {
  const [exam, setExam] = useState("");
  const [reason, setReason] = useState("");
  const [cards, setCards] = useState<CdsCard[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isCt = /\bct[a-z]?\b/i.test(exam) && !/\b(pet|spect)\s*[/-]?\s*ct\b/i.test(exam);

  // Ask the CDS Hooks service once typing pauses. Only the answer to the latest draft is shown:
  // a slower reply to an earlier draft is dropped.
  useEffect(() => {
    setCards(null);
    if (!isCt || reason.trim().length < 8) { setChecking(false); return; }
    let current = true;
    const t = setTimeout(() => {
      setChecking(true);
      api.cdsOrderSelect(pid, exam, reason)
        .then((r) => current && setCards(r.cards))
        .catch(() => current && setCards([]))
        .finally(() => current && setChecking(false));
    }, 650);
    return () => { current = false; clearTimeout(t); };
  }, [exam, reason, pid, isCt]);

  const sign = async () => {
    setBusy(true);
    setErr(null);
    try {
      const b = await api.createOrder({ patient_id: pid, text: exam.trim(), reason: reason.trim() || undefined });
      onSigned(b);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="fade overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h3 className="text-[13px] font-semibold">New imaging order</h3>
        <button onClick={onClose} aria-label="Close order" className="grid size-7 cursor-pointer place-items-center rounded-full text-muted hover:bg-white/5 hover:text-fg"><X className="size-4" /></button>
      </div>
      <div className="grid gap-4 p-4 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block">
            <Label>Exam</Label>
            <input list="ct-catalog" value={exam} onChange={(e) => setExam(e.target.value)} placeholder="Start typing, e.g. CT abdomen and pelvis…"
              className="mt-1.5 h-10 w-full rounded-lg border border-line bg-white/[0.02] px-3 text-[14px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
            <datalist id="ct-catalog">{CT_CATALOG.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label className="block">
            <Label>Reason for exam</Label>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Clinical question and relevant history"
              className="mt-1.5 w-full resize-none rounded-lg border border-line bg-white/[0.02] px-3 py-2.5 text-[14px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
          </label>
          {exam && !isCt && <p className="text-[12.5px] text-muted">ProtocolIQ protocols CT only; other modalities are ordered without it.</p>}
          {err && <p className="text-[12.5px] text-risk">{err}</p>}
          <div className="flex items-center gap-2">
            <Button variant="solid" onClick={sign} loading={busy} disabled={!isCt || !reason.trim()}>Sign order</Button>
            <span className="text-[12px] text-subtle">Signing writes a ServiceRequest to FHIR and sends it for protocoling.</span>
          </div>
        </div>
        <div className="space-y-2">
          <Label>Decision support</Label>
          {checking && <p className="flex items-center gap-2 text-[12.5px] text-muted"><span className="size-1.5 animate-pulse rounded-full bg-accent" /> Asking ProtocolIQ…</p>}
          {!checking && cards === null && <p className="text-[12.5px] text-subtle">Advice appears here once you enter a CT exam and a reason.</p>}
          {!checking && cards?.length === 0 && <p className="text-[12.5px] text-subtle">No advice for this order.</p>}
          {cards?.map((c) => <CdsCardView key={c.uuid} card={c} onApply={(x) => setExam(x)} />)}
        </div>
      </div>
    </Card>
  );
}

function Orders({ pid, orders, onOpenOrder, onSigned, onCancelled }: {
  pid: string; orders: Brief[]; onOpenOrder: (oid: string) => void; onSigned: (b: Brief) => void; onCancelled: (oid: string) => void;
}) {
  const [composing, setComposing] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cancel = async (oid: string) => {
    setCancelling(oid); setErr(null);
    try { await api.cancelOrder(oid); onCancelled(oid); }
    catch (e) { setErr(`Could not cancel the order: ${(e as Error).message}`); }
    finally { setCancelling(null); }
  };
  return (
    <div className="space-y-4">
      {composing ? (
        <Composer pid={pid} onClose={() => setComposing(false)} onSigned={(b) => { setComposing(false); onSigned(b); }} />
      ) : (
        <Button variant="outline" onClick={() => setComposing(true)} icon={<Plus className="size-4" />}>New imaging order</Button>
      )}
      {err && <p className="text-[13px] text-risk" role="alert">{err}</p>}
      <Card className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="border-b border-line text-left text-subtle">
            <tr><th className="px-4 py-2.5 font-medium">Exam</th><th className="hidden px-2 py-2.5 font-medium md:table-cell">Reason</th><th className="px-2 py-2.5 font-medium">Status</th><th className="px-4 py-2.5" /></tr>
          </thead>
          <tbody>
            {orders.map((b) => (
              <tr key={b.order.order_id} className="border-b border-line last:border-b-0">
                <td className="px-4 py-3 align-top">
                  <div className="font-medium">{b.order.text}</div>
                  <OrderMeta b={b} />
                  <div className="num text-[11.5px] text-subtle">{b.order.authored ? `Ordered ${fmtDate(b.order.authored)}` : ""}{b.approval?.fhir.service_request ? ` · ${b.approval.fhir.service_request}` : ""}</div>
                </td>
                <td className="hidden max-w-[320px] px-2 py-3 align-top text-muted md:table-cell">{b.order.reason}</td>
                <td className="px-2 py-3 align-top"><OrderStatus b={b} /></td>
                <td className="px-4 py-3 text-right align-top">
                  <div className="flex items-center justify-end gap-1.5">
                    {/* orders entered in this EHR session can be cancelled; the hospital's worklist cannot */}
                    {b.order.order_id.startsWith("piq-") && b.status === "pending" && (
                      <Button size="sm" variant="ghost" loading={cancelling === b.order.order_id} onClick={() => cancel(b.order.order_id)}>Cancel order</Button>
                    )}
                    <ProtocolIQButton onClick={() => onOpenOrder(b.order.order_id)} />
                  </div>
                </td>
              </tr>
            ))}
            {!orders.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">No orders yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/* ================================================================ chart */

export function Chart({ pid, tab, onTab, orders, onOpenOrder, onSigned, onCancelled, onPassages }: {
  pid: string; tab: ChartTab; onTab: (t: ChartTab) => void; orders: Brief[];
  onOpenOrder: (oid: string) => void; onSigned: (b: Brief) => void; onCancelled: (oid: string) => void; onPassages: (p: Record<string, Passage>) => void;
}) {
  const [data, setData] = useState<PatientResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [labs, setLabs] = useState<{ egfr: LabPoint[]; creatinine: LabPoint[] } | null>(null);
  useEffect(() => {
    let live = true;
    setData(null); setErr(null); setLabs(null);
    api.patient(pid).then((d) => live && setData(d)).catch((e) => live && setErr(e.message));
    api.labs(pid).then((l) => live && setLabs(l)).catch(() => live && setLabs({ egfr: [], creatinine: [] }));
    return () => { live = false; };
  }, [pid]);

  if (err) return <div className="p-6 text-[14px] text-risk">Could not read this patient's record: {err}</div>;
  if (!data) return <div className="space-y-4 p-6"><Skeleton className="h-16" /><Skeleton className="h-64" /></div>;

  const pending = orders.filter((o) => o.status === "pending").length;
  const tabs: [ChartTab, string, number?][] = [["summary", "Summary"], ["results", "Results"], ["imaging", "Imaging"], ["orders", "Orders", pending], ["ask", "Ask ProtocolIQ"]];
  return (
    <div>
      <Banner data={data} />
      <div className="scroll-thin flex gap-0.5 overflow-x-auto border-b border-line bg-panel px-2 sm:gap-1 sm:px-5" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => onTab(k)}
            className={cx("relative shrink-0 cursor-pointer whitespace-nowrap px-2 py-2.5 text-[13px] font-medium transition-colors sm:px-3", tab === k ? "text-fg" : "text-muted hover:text-fg")}>
            {k === "ask" ? <span className="inline-flex items-center gap-1.5"><Sparkles className="size-3.5 text-accent" /><span className="sm:hidden">Ask</span><span className="hidden sm:inline">{label}</span></span> : label}{n ? <span className="num ml-1.5 rounded-full bg-warn/15 px-1.5 text-[11px] text-warn">{n}</span> : null}
            {tab === k && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-fg" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="p-4 sm:p-6">
        {tab === "summary" && <Summary data={data} labs={labs} orders={orders} onOpenOrder={onOpenOrder} onTab={onTab} />}
        {tab === "results" && <Results labs={labs} />}
        {tab === "imaging" && <Imaging data={data} />}
        {tab === "orders" && <Orders pid={pid} orders={orders} onOpenOrder={onOpenOrder} onSigned={onSigned} onCancelled={onCancelled} />}
        {tab === "ask" && (
          <div className="mx-auto max-w-[860px]">
            <Chat
              key={pid}
              compact
              endpoint={`/api/chat/patient/${encodeURIComponent(pid)}`}
              onPassages={onPassages}
              placeholder={`Ask about ${data.patient.display_name || data.patient.name}…`}
              intro={
                <div className="flex items-start gap-3">
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                  <p className="text-[14px] leading-relaxed text-fg-2">
                    Ask about this patient's record, imaging and reports, CT orders and protocols. Answers cite the patient's FHIR record and the
                    UW protocols, ACR Appropriateness Criteria and ACR Contrast Manual, sentence by sentence.
                  </p>
                </div>
              }
              suggestions={[
                "Is IV contrast safe for this patient right now?",
                "Summarize the kidney function trend.",
                "What did the most recent imaging report say?",
                "Which CT protocol fits the open order, and why?",
                "Any allergies that matter for a CT with contrast?",
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function usePatientContrast(pid: string | null) {
  const [d, setD] = useState<PatientResponse | null>(null);
  useEffect(() => {
    if (!pid) return;
    let live = true;
    api.patient(pid).then((x) => live && setD(x)).catch(() => {});
    return () => { live = false; };
  }, [pid]);
  return d;
}
