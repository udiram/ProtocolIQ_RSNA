// The patient chart of the demo EHR ("Cedar EHR"). Plain host chrome; ProtocolIQ appears only where the
// plugin acts: the advice card while ordering, and the "ProtocolIQ" button on each CT order.
import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Brief, type CdsCard, type LabPoint, type Passage, type PatientResponse, type PatientSummary } from "../api";
import { Chat } from "../chat/Chat";
import { ExamName } from "../exam";
import { ageFrom, daysSince, egfrTone, fmtAge, fmtDate, type Tone } from "../format";
import { PIQLogo } from "../plugin/Plugin";
import { Button, Card, Flag, IconButton, Label, Skeleton, Tabs, Tag, cx, inputCls } from "../ui";
import { ImagingBrowser } from "../viewer/Browser";

export type ChartTab = "summary" | "results" | "imaging" | "orders" | "ask";

const clean = (s: string) => s.replace(/\s*\((disorder|finding|substance|procedure|situation)\)/, "");
/** Problems that change how a CT is protocoled (contrast risk, indication, follow-up) are listed first. */
const MATTERS = /kidney|renal|nephro|dialysis|diabet|cancer|carcinoma|neoplasm|malignan|tumou?r|lymphoma|leukemia|myeloma|metasta|heart failure|transplant|fibrillation|aneurysm|embol|thrombos|stroke|cirrhosis|pancrea|sickle|thyroid/i;

/* ================================================================ shared with the worklist */

export function PriorityFlag({ priority, size = "sm" }: { priority?: string | null; size?: "sm" | "md" }) {
  if (!priority || priority === "routine") return null;
  return priority === "stat" ? <Flag tone="ink" size={size}>STAT</Flag> : <Tag className="caps">{priority}</Tag>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-mute">{label}</dt>
      <dd className="flex items-center gap-1.5 whitespace-nowrap font-bold">{children}</dd>
    </div>
  );
}

/** The few facts a protocoling radiologist checks on every patient: kidney function, allergies, size. */
export function PatientFacts({ p }: { p: PatientSummary }) {
  const egfrDays = daysSince(p.egfr?.date);
  const contrastAllergy = p.allergies.find((a) => a.is_iodinated_contrast);
  const tone = egfrTone(p.egfr);
  // metformin only changes the plan when the kidneys are failing (acute injury, or eGFR below 30)
  const metforminMatters = p.on_metformin && (p.has_acute_kidney_injury || (p.egfr != null && p.egfr.value < 30));
  return (
    <dl className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
      <Fact label="eGFR">
        {p.egfr ? <>{p.egfr.value.toFixed(0)}<span className="font-normal text-mute">{fmtAge(egfrDays)}</span>{tone === "risk" ? <Flag tone="risk">Below 30</Flag> : tone === "warn" ? <Flag tone="warn">Below 45</Flag> : null}</> : <Flag tone="warn">None on record</Flag>}
      </Fact>
      <Fact label="Allergies">
        {contrastAllergy ? <Flag tone="risk">Contrast allergy</Flag> : p.allergies.length ? `${p.allergies.length} recorded` : "None"}
      </Fact>
      {p.weight_kg != null && <Fact label="Weight">{Math.round(p.weight_kg / 0.45359237)} lb<span className="font-normal text-mute">{p.weight_kg} kg{p.bmi ? ` · BMI ${p.bmi}` : ""}</span></Fact>}
      {(p.on_metformin || p.on_dialysis || p.has_acute_kidney_injury) && (
        <div className="flex items-center gap-1.5 self-end pb-0.5">
          {p.on_dialysis && <Flag tone="risk">Dialysis</Flag>}
          {p.has_acute_kidney_injury && <Flag tone="risk">Acute kidney injury</Flag>}
          {p.on_metformin && (metforminMatters ? <Flag tone="warn">Metformin</Flag> : <Tag>On metformin</Tag>)}
        </div>
      )}
    </dl>
  );
}

export function ProtocolIQButton({ onClick, label = "ProtocolIQ", active }: { onClick: () => void; label?: string; active?: boolean }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={cx("inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-ctl border px-2.5 text-ui font-semibold transition-colors",
        active ? "border-guest bg-guest text-guest-ink" : "border-guest bg-sheet text-guest hover:bg-guest-soft")}>
      <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="8" cy="8" r="1.9" fill="currentColor" /></svg>
      {label}
    </button>
  );
}

/* ================================================================ banner */

function Banner({ data }: { data: PatientResponse }) {
  const p = data.patient;
  const age = ageFrom(p.birth_date);
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5 bg-sheet px-4 pb-2 pt-4 sm:px-6">
      <div className="min-w-0">
        <h1 className="truncate text-title font-extrabold tracking-[-0.02em]">{p.display_name || p.name}</h1>
        <div className="text-ui text-mute">
          {age != null ? `${age} y` : "age unknown"} · {p.sex ?? "sex unknown"} · DOB {p.birth_date ?? "unknown"} · MRN <span className="code inline-block max-w-[10ch] truncate align-bottom sm:max-w-none" title={p.mrn ?? p.patient_id}>{p.mrn ?? p.patient_id}</span>
        </div>
      </div>
      <PatientFacts p={p} />
    </div>
  );
}

/* ================================================================ small charts */

const STROKE: Record<Tone, string> = { ok: "var(--color-ok)", warn: "var(--color-warn-ink)", risk: "var(--color-risk)", neutral: "var(--color-mute)", info: "var(--color-mute)", accent: "var(--color-guest)" };

function LineChart({ points, unit, bands }: { points: LabPoint[]; unit: string; bands?: { at: number; label: string; tone: Tone }[] }) {
  if (points.length < 2) return <p className="text-mute">{points.length ? "Only one result on record." : "No results on record."}</p>;
  const w = 560, h = 168, pad = { l: 34, r: bands?.length ? 104 : 12, t: 14, b: 24 };
  const xs = points.map((p) => new Date(p.date).getTime());
  const ys = points.map((p) => p.value);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(0, ...ys), y1 = Math.max(...ys, ...(bands ?? []).map((b) => b.at)) * 1.1;
  const X = (t: number) => pad.l + ((t - x0) / Math.max(1, x1 - x0)) * (w - pad.l - pad.r);
  const Y = (v: number) => h - pad.b - ((v - y0) / Math.max(1e-6, y1 - y0)) * (h - pad.t - pad.b);
  const d = points.map((p, i) => `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(p.value).toFixed(1)}`).join("");
  const last = points.at(-1)!;
  const tick = (v: number) => (y1 / 1.1 < 10 ? v.toFixed(1) : String(Math.round(v)));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label={`${points.length} results from ${points[0].date} to ${last.date}; latest ${last.value} ${unit}`}>
      {bands?.map((b, i) => (
        <g key={b.at}>
          <line x1={pad.l} x2={w - pad.r} y1={Y(b.at)} y2={Y(b.at)} stroke={STROKE[b.tone]} strokeDasharray="5 4" />
          <text x={w - pad.r + 8} y={Y(b.at) + (bands.length > 1 ? (i === 0 ? -1 : 11) : 4)} fontSize="12" fontWeight="600" fill="var(--color-ink)">{b.label}</text>
        </g>
      ))}
      <line x1={pad.l} x2={w - pad.r} y1={h - pad.b} y2={h - pad.b} stroke="var(--color-rule-strong)" />
      <text x={pad.l - 6} y={Y(y1 / 1.1) + 4} textAnchor="end" fontSize="12" fill="var(--color-mute)">{tick(y1 / 1.1)}</text>
      <text x={pad.l - 6} y={h - pad.b} textAnchor="end" fontSize="12" fill="var(--color-mute)">{tick(y0)}</text>
      <text x={pad.l} y={h - 6} fontSize="12" fill="var(--color-mute)">{points[0].date.slice(0, 7)}</text>
      <text x={w - pad.r} y={h - 6} textAnchor="end" fontSize="12" fill="var(--color-mute)">{last.date.slice(0, 7)}</text>
      <path d={d} fill="none" stroke="var(--color-ink)" strokeWidth="1.75" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={i} cx={X(xs[i])} cy={Y(p.value)} r={i === points.length - 1 ? 4 : 2} fill={i === points.length - 1 ? "var(--color-ink)" : "var(--color-sheet)"} stroke="var(--color-ink)" strokeWidth="1.5" />)}
    </svg>
  );
}

/* ================================================================ tabs */

function Panel({ title, children, action, className }: { title: string; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <Card className={cx("overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2.5">
        <h2 className="text-ui font-bold">{title}</h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </Card>
  );
}

function PanelLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button onClick={onClick} className="cursor-pointer text-meta font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:decoration-ink">{children}</button>;
}

function OrderStatus({ b }: { b: Brief }) {
  return b.status === "approved" ? <Flag tone="ok">Protocoled</Flag> : <span className="whitespace-nowrap text-meta font-semibold text-ink-2">Awaiting protocol</span>;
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
    <div className="grid gap-4 @4xl:grid-cols-2">
      <Panel title="CT orders" action={<PanelLink onClick={() => onTab("orders")}>All orders</PanelLink>}>
        {orders.length ? (
          <ul className="-my-2.5 divide-y divide-rule">
            {orders.map((b) => (
              <li key={b.order.order_id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                <div className="min-w-[12rem] flex-1">
                  <div className="flex items-center gap-2"><PriorityFlag priority={b.order.priority} /><ExamName text={b.order.text} className="font-semibold" /></div>
                  <div className="text-meta text-mute">{b.order.reason}</div>
                </div>
                <OrderStatus b={b} />
                <ProtocolIQButton onClick={() => onOpenOrder(b.order.order_id)} />
              </li>
            ))}
          </ul>
        ) : <p className="text-mute">No CT orders. Use the Orders tab to place one.</p>}
      </Panel>
      <Panel title="Kidney function" action={<PanelLink onClick={() => onTab("results")}>All results</PanelLink>}>
        <dl className="flex gap-8">
          <div>
            <dt><Label>Latest eGFR</Label></dt>
            <dd className="text-lead font-extrabold">{p.egfr ? p.egfr.value.toFixed(0) : "None"} <span className="text-ui font-normal text-mute">{p.egfr ? `mL/min · ${fmtDate(p.egfr.date)} · ${fmtAge(daysSince(p.egfr.date))}` : "on record"}</span>{conflict(p.egfr)}</dd>
          </div>
          <div>
            <dt><Label>Creatinine</Label></dt>
            <dd className="text-lead font-extrabold">{p.creatinine ? p.creatinine.value.toFixed(2) : "None"} <span className="text-ui font-normal text-mute">{p.creatinine ? `${p.creatinine.unit ?? "mg/dL"} · ${fmtDate(p.creatinine.date)}` : "on record"}</span>{conflict(p.creatinine)}</dd>
          </div>
        </dl>
        <div className="mt-3">{labs ? <LineChart points={labs.egfr} unit="mL/min" bands={[{ at: 45, label: "45 precautions", tone: "warn" }, { at: 30, label: "30 high risk", tone: "risk" }]} /> : <Skeleton className="h-28" />}</div>
      </Panel>
      <Panel title="Problems" action={<span className="text-meta text-mute">Relevant to CT first</span>}>
        {problems.length ? (
          <ul className="space-y-1">{problems.map((c) => (
            <li key={c.display} className="flex items-baseline justify-between gap-3">
              <span className={MATTERS.test(c.display) ? "font-semibold" : "text-ink-2"}>{clean(c.display)}</span><span className="shrink-0 text-meta text-mute">{c.date ?? ""}</span>
            </li>
          ))}</ul>
        ) : <p className="text-mute">None recorded.</p>}
      </Panel>
      <Panel title="Medications and allergies">
        <Label>Allergies</Label>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {p.allergies.length ? p.allergies.map((a) => (a.is_iodinated_contrast
            ? <Flag key={a.substance} tone="risk">{clean(a.substance)}{a.reaction_severity ? ` · ${a.reaction_severity}` : ""}</Flag>
            : <Tag key={a.substance}>{clean(a.substance)}{a.reaction_severity ? ` · ${a.reaction_severity}` : ""}</Tag>
          )) : <span className="text-mute">None recorded</span>}
        </div>
        <Label className="mt-4">Active medications</Label>
        <ul className="mt-1 space-y-0.5 text-ink-2">
          {p.medications.slice(0, 8).map((m) => <li key={m.display} className="truncate">{m.display}</li>)}
          {!p.medications.length && <li className="text-mute">None active</li>}
        </ul>
      </Panel>
      <Panel title="Recent imaging" className="@4xl:col-span-2" action={<PanelLink onClick={() => onTab("imaging")}>All imaging</PanelLink>}>
        <ImagingBrowser pid={p.patient_id} patientName={p.display_name || p.name} compact />
      </Panel>
    </div>
  );
}

/** Two different values recorded for the same time: say so, and say which one is used. */
function conflict(lab: { value: number; also?: number[] } | null) {
  if (!lab?.also?.length) return null;
  return <Flag tone="warn" className="ml-2 align-[2px]" title={`The record also holds ${lab.also.join(", ")} for the same time. The value indicating worse kidney function is used.`}>Conflicting result: {lab.also.join(", ")}</Flag>;
}

function Results({ labs }: { labs: { egfr: LabPoint[]; creatinine: LabPoint[] } | null }) {
  if (!labs) return <Skeleton className="h-64" />;
  const newest = (pts: LabPoint[], t: string) => [...pts].reverse().map((x) => ({ ...x, t }));
  const all = [...newest(labs.egfr, "eGFR"), ...newest(labs.creatinine, "Creatinine")].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="grid gap-4 @4xl:grid-cols-2">
      <Panel title="eGFR, mL/min/1.73 m²">
        <LineChart points={labs.egfr} unit="mL/min" bands={[{ at: 45, label: "45 precautions", tone: "warn" }, { at: 30, label: "30 high risk", tone: "risk" }]} />
      </Panel>
      <Panel title="Creatinine, mg/dL">
        <LineChart points={labs.creatinine} unit="mg/dL" />
      </Panel>
      <Panel title="All kidney results" className="@4xl:col-span-2">
        {all.length ? (
          <div className="scroll-thin -my-1 max-h-80 overflow-y-auto">
            <table className="w-full">
              <thead><tr className="text-left text-meta text-mute"><th className="pb-1.5 font-semibold">Date</th><th className="pb-1.5 font-semibold">Test</th><th className="pb-1.5 text-right font-semibold">Value</th></tr></thead>
              <tbody>
                {all.map((r, i) => (
                  <tr key={i} className="border-t border-rule">
                    <td className="py-1.5 text-ink-2">{r.date}</td><td className="py-1.5">{r.t}</td>
                    <td className="py-1.5 text-right font-semibold">{r.conflict && <Flag tone="warn" className="mr-2 align-[1px]" title="Another result of this test was recorded for the same time with a different value">Same-time conflict</Flag>}{r.t === "eGFR" && r.value < 30 && <Flag tone="risk" className="mr-2 align-[1px]">Below 30</Flag>}{r.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-mute">No kidney results on record.</p>}
      </Panel>
    </div>
  );
}

function Imaging({ data }: { data: PatientResponse }) {
  const p = data.patient;
  return (
    <div className="space-y-4">
      <ImagingBrowser pid={p.patient_id} patientName={p.display_name || p.name} />
      <Panel title="Imaging history (FHIR ImagingStudy)">
        {p.prior_imaging.length ? (
          <ul className="-my-2 divide-y divide-rule">
            {p.prior_imaging.map((s, i) => (
              <li key={i} className="flex items-baseline gap-3 py-2">
                <span className="w-24 shrink-0 text-ink-2">{s.date}</span>
                <span className="w-10 shrink-0 font-semibold">{s.modality}</span>
                <span>{clean(s.description)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-mute">No prior imaging on record.</p>}
      </Panel>
    </div>
  );
}

/* ================================================================ orders + composer */

const CT_CATALOG = [
  "CT head without IV contrast", "CTA head and neck with IV contrast", "CT neck with IV contrast",
  "CT chest without IV contrast", "CT chest with IV contrast", "CTA chest (pulmonary embolism) with IV contrast",
  "CT chest abdomen and pelvis with IV contrast", "CT abdomen and pelvis with IV contrast", "CT abdomen and pelvis without IV contrast",
  "CT abdomen with IV contrast multiphase", "CTA abdomen and pelvis with IV contrast", "CT abdomen and pelvis without and with IV contrast",
];

function md(text: string): ReactNode {
  // tiny renderer for CDS card detail: **bold**, _italic_, "- " bullets
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((part, i) =>
    part.startsWith("**") ? <strong key={i} className="font-bold text-ink">{part.slice(2, -2)}</strong>
      : part.startsWith("_") && part.endsWith("_") ? <em key={i} className="not-italic text-mute">{part.slice(1, -1)}</em> : part);
  return text.split("\n").map((l, i) => l.startsWith("- ")
    ? <li key={i} className="ml-4 list-disc">{inline(l.slice(2))}</li>
    : <p key={i}>{inline(l)}</p>);
}

function CdsCardView({ card, onApply }: { card: CdsCard; onApply: (exam: string) => void }) {
  const [more, setMore] = useState(false);
  return (
    <div className="guest fade border-2 border-ink bg-sheet" role="status">
      <div className="flex items-center gap-2 border-b border-rule px-3 py-1.5">
        <PIQLogo size={16} /><span className="text-meta font-extrabold text-guest">ProtocolIQ</span>
        <span className="text-meta text-mute">CDS Hooks · order-select</span>
        {card.indicator !== "info" && <Flag tone={card.indicator === "critical" ? "risk" : "warn"} className="ml-auto">{card.indicator === "critical" ? "High risk" : "Needs attention"}</Flag>}
      </div>
      <div className="px-3 py-2.5">
        <p className="font-semibold leading-snug">{card.extension?.protocoliq?.summary ?? card.summary}</p>
        {more && <div className="mt-2 space-y-1 text-ink-2">{md(card.detail)}</div>}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {card.suggestions?.map((s) => {
            const exam = s.actions[0]?.resource?.code?.text;
            // a change the service does not recommend (the better-rated exam is high risk for this patient) is offered, not pushed
            return exam ? <Button key={s.uuid} size="sm" variant={s.isRecommended === false ? undefined : "primary"} onClick={() => onApply(exam)}>{s.label}</Button> : null;
          })}
          <button onClick={() => setMore((v) => !v)} className="cursor-pointer text-meta font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:decoration-ink">{more ? "Hide details" : "Details"}</button>
        </div>
      </div>
    </div>
  );
}

/** Two orders worth trying, both through the same CDS Hooks call an outside EHR would make. Nothing is saved until Sign. */
const EXAMPLES: { label: string; exam: string; reason: string }[] = [
  { label: "Suspected appendicitis, ordered without contrast", exam: "CT abdomen and pelvis without IV contrast", reason: "Right lower quadrant pain, fever, leukocytosis. Suspected appendicitis." },
  { label: "A vague order", exam: "CT", reason: "pain" },
];

function Composer({ pid, onClose, onSigned }: { pid: string; onClose: () => void; onSigned: (b: Brief) => void }) {
  const [exam, setExam] = useState("");
  const [reason, setReason] = useState("");
  const [cards, setCards] = useState<CdsCard[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isCt = /\bct[a-z]?\b/i.test(exam) && !/\b(pet|spect)\s*[/-]?\s*ct\b/i.test(exam);

  // Ask the CDS Hooks service once typing pauses. Only the answer to the latest draft is shown:
  // a slower reply to an earlier draft is dropped. It is asked as soon as the exam is a CT, with or without a
  // reason: a missing body region, a too-general reason and a contrast risk are all worth saying early.
  useEffect(() => {
    setCards(null);
    if (!isCt) { setChecking(false); return; }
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
      <div className="flex items-center justify-between border-b border-rule py-1.5 pl-4 pr-2">
        <h2 className="text-ui font-bold">New imaging order</h2>
        <IconButton label="Close the order form" onClick={onClose}><X className="size-4" /></IconButton>
      </div>
      <div className="grid gap-x-6 gap-y-5 p-4 @3xl:grid-cols-2">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="text-meta font-semibold text-mute" title="An example only fills the two fields and previews the advice. Nothing is saved until you sign.">Try an example (preview only)</span>
            {EXAMPLES.map((x) => (
              <button key={x.label} type="button" onClick={() => { setExam(x.exam); setReason(x.reason); }}
                className="cursor-pointer rounded-ctl border border-rule-strong bg-sheet px-2 py-1 text-meta font-semibold text-ink-2 transition-colors hover:border-ink hover:text-ink">{x.label}</button>
            ))}
          </div>
          <label className="block">
            <Label>Exam</Label>
            <input list="ct-catalog" value={exam} onChange={(e) => setExam(e.target.value)} placeholder="Start typing, e.g. CT abdomen and pelvis" className={cx(inputCls, "mt-1 h-10")} />
            <datalist id="ct-catalog">{CT_CATALOG.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label className="block">
            <Label>Reason for exam</Label>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Clinical question and relevant history" className={cx(inputCls, "mt-1 resize-none py-2")} />
          </label>
          {exam && !isCt && <p className="text-ink-2">ProtocolIQ protocols CT only; other modalities are ordered without it.</p>}
          {err && <p className="font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>{err}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button variant="solid" onClick={sign} loading={busy} disabled={!isCt || !reason.trim()}>Sign order</Button>
            <span className="text-meta text-mute">{isCt && !reason.trim() ? "Add a reason for exam to sign." : "Signing writes a ServiceRequest to FHIR and sends it for protocoling."}</span>
          </div>
        </div>
        <div className="space-y-2">
          <Label>Decision support</Label>
          {checking && <p className="flex items-center gap-2 text-ink-2"><span className="size-2 animate-pulse rounded-full bg-guest" /> Asking ProtocolIQ…</p>}
          {!checking && cards === null && <p className="text-mute">{!exam.trim() ? "Type an exam, or try an example. Advice appears as you type." : !isCt ? "ProtocolIQ checks CT orders only." : "Checking…"}</p>}
          {!checking && cards?.length === 0 && <p className="text-mute">No advice for this order.</p>}
          {cards?.map((c) => <CdsCardView key={c.uuid} card={c} onApply={(x) => setExam(x)} />)}
        </div>
      </div>
    </Card>
  );
}

function Orders({ pid, orders, openOrder, onOpenOrder, onSigned, onCancelled, compose }: {
  pid: string; orders: Brief[]; openOrder?: string; onOpenOrder: (oid: string) => void; onSigned: (b: Brief) => void; onCancelled: (oid: string) => void;
  /** Arrived by a link that asks for the order form (the Overview's tour): open it. */
  compose?: boolean;
}) {
  const [composing, setComposing] = useState(!!compose);
  useEffect(() => { if (compose) setComposing(true); }, [compose]);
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
      {composing
        ? <Composer pid={pid} onClose={() => setComposing(false)} onSigned={(b) => { setComposing(false); onSigned(b); }} />
        : <Button variant="solid" onClick={() => setComposing(true)} icon={<Plus className="size-4" />}>New imaging order</Button>}
      {err && <p className="font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>{err}</p>}
      <Card className="overflow-hidden">
        <div className="border-b border-rule bg-panel px-4 py-2 text-meta font-semibold text-mute">CT orders</div>
        <ul className="divide-y divide-rule">
          {orders.map((b) => {
            const mine = b.order.order_id.startsWith("piq-") && b.status === "pending"; // entered in this session: can be cancelled
            return (
              <li key={b.order.order_id} className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3", openOrder === b.order.order_id && "shadow-[inset_0_0_0_2px_var(--color-ink)]")}>
                <div className="min-w-[14rem] flex-1">
                  <div className="flex flex-wrap items-center gap-2"><PriorityFlag priority={b.order.priority} /><ExamName text={b.order.text} className="font-bold" /></div>
                  <div className="text-ink-2">{b.order.reason}</div>
                  <div className="text-meta text-mute">
                    {[b.order.setting, b.order.requester, b.order.authored ? `ordered ${fmtDate(b.order.authored)}` : null].filter(Boolean).join(" · ")}
                    {b.approval?.fhir.service_request && <> · <span className="code">{b.approval.fhir.service_request}</span></>}
                  </div>
                </div>
                <OrderStatus b={b} />
                <ProtocolIQButton onClick={() => onOpenOrder(b.order.order_id)} active={openOrder === b.order.order_id} />
                {/* destructive and alone: its own line end, away from the button that opens the order */}
                {mine && <Button size="sm" variant="danger" className="ml-6" loading={cancelling === b.order.order_id} onClick={() => cancel(b.order.order_id)}>Cancel order</Button>}
              </li>
            );
          })}
          {!orders.length && <li className="px-4 py-10 text-center text-mute">No CT orders for this patient yet.</li>}
        </ul>
      </Card>
    </div>
  );
}

/* ================================================================ chart */

export function Chart({ pid, tab, onTab, orders, openOrder, onOpenOrder, onSigned, onCancelled, onPassages, compose }: {
  pid: string; tab: ChartTab; onTab: (t: ChartTab) => void; orders: Brief[]; openOrder?: string; compose?: boolean;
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

  if (err) return <div className="p-6 font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>Could not read this patient's record: {err}</div>;
  if (!data) return <div className="space-y-4 p-6"><Skeleton className="h-16" /><Skeleton className="h-64" /></div>;

  const pending = orders.filter((o) => o.status === "pending").length;
  return (
    <div className="@container">
      <div className="border-b border-rule bg-sheet">
        <Banner data={data} />
        <Tabs className="px-4 sm:px-6" label="Chart sections" value={tab} onChange={onTab}
          items={[{ key: "summary", label: "Summary" }, { key: "results", label: "Results" }, { key: "imaging", label: "Imaging" }, { key: "orders", label: "Orders", count: pending || null },
            { key: "ask", label: <span className="flex items-center gap-1.5"><PIQLogo size={14} /><span className="sm:hidden">Ask</span><span className="hidden sm:inline">Ask ProtocolIQ</span></span> }]} />
      </div>
      <div className="mx-auto max-w-[1320px] p-4 sm:p-6">
        {tab === "summary" && <Summary data={data} labs={labs} orders={orders} onOpenOrder={onOpenOrder} onTab={onTab} />}
        {tab === "results" && <Results labs={labs} />}
        {tab === "imaging" && <Imaging data={data} />}
        {tab === "orders" && <Orders pid={pid} orders={orders} openOrder={openOrder} onOpenOrder={onOpenOrder} onSigned={onSigned} onCancelled={onCancelled} compose={compose} />}
        {tab === "ask" && (
          <Card className="mx-auto max-w-[860px] p-4 sm:p-5">
            <Chat
              key={pid}
              compact
              endpoint={`/api/chat/patient/${encodeURIComponent(pid)}`}
              onPassages={onPassages}
              placeholder={`Ask about ${data.patient.display_name || data.patient.name}`}
              intro={
                <p className="max-w-[70ch] text-ink-2">
                  Ask about this patient's record, imaging and reports, CT orders and protocols. Answers cite the patient's FHIR record, the UW
                  protocols, the ACR Appropriateness Criteria and the ACR Contrast Manual, sentence by sentence.
                </p>
              }
              suggestions={[
                "Is IV contrast safe for this patient right now?",
                "Summarize the kidney function trend.",
                "What did the most recent imaging report say?",
                "Which CT protocol fits the open order, and why?",
                "Any allergies that matter for a CT with contrast?",
              ]}
            />
          </Card>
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
