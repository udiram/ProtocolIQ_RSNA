// Radiology protocoling worklist: every CT order across patients, most urgent first, with the contrast
// check (fixed rules, no model) already run on each record. Opening an order keeps the list at the left and
// puts the patient and ProtocolIQ's proposal beside it, so the queue can be cleared without leaving the page.
import { ArrowLeft, ChevronDown, ChevronRight, ChevronUp, ClipboardCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Brief, Passage, RecResult } from "../api";
import { ExamName } from "../exam";
import { DECISION, sexShort } from "../format";
import { PluginPanel } from "../plugin/Plugin";
import { Button, Card, Empty, Flag, IconButton, SearchInput, Skeleton, Status, Tabs, cx } from "../ui";
import { PatientFacts, PriorityFlag, usePatientContrast } from "./Chart";

type Show = "pending" | "approved";
type Triage = "all" | "stat" | "high_risk" | "attention";
const TRIAGE: { key: Triage; label: string; short: string; test: (b: Brief) => boolean }[] = [
  { key: "all", label: "All", short: "All", test: () => true },
  { key: "stat", label: "STAT", short: "STAT", test: (b) => b.order.priority === "stat" },
  { key: "high_risk", label: "Contrast high risk", short: "High risk", test: (b) => b.patient?.contrast === "high_risk" },
  { key: "attention", label: "Precautions or labs needed", short: "Attention", test: (b) => b.patient?.contrast === "precautions" || b.patient?.contrast === "needs_data" },
];

/** "Precautions · dialysis": the reason rides along when the label alone would look wrong beside the eGFR. */
function contrastShort(b: Brief): string {
  const p = b.patient!;
  return p.contrast_note ? `${DECISION[p.contrast].short} · ${p.contrast_note}` : DECISION[p.contrast].short;
}

function ContrastCheck({ b }: { b: Brief }) {
  if (!b.patient) return null;
  return <Status tone={DECISION[b.patient.contrast].tone}>{contrastShort(b)}</Status>;
}

function Egfr({ b }: { b: Brief }) {
  if (!b.patient) return null;
  return b.patient.egfr ? <span className="font-semibold text-ink">{b.patient.egfr.value.toFixed(0)}</span> : <span className="text-mute">none</span>;
}

function useFilter(briefs: Brief[]) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("pending");
  const [triage, setTriage] = useState<Triage>("all");
  // Nothing disappears: an order approved in this sitting stays in its place in the awaiting list, stamped,
  // until the list is reloaded. (The count beside the tab is always the true number still waiting.)
  const wasPending = useRef(new Set<string>());
  const inTab = useMemo(() => {
    for (const x of briefs) if (x.status === "pending") wasPending.current.add(x.order.order_id);
    return briefs.filter((x) => x.status === show || (show === "pending" && wasPending.current.has(x.order.order_id)));
  }, [briefs, show]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const t = TRIAGE.find((x) => x.key === triage)!;
    return inTab.filter((b) => t.test(b) && (!s || [b.order.text, b.order.reason, b.patient?.name, b.order.setting, b.order.priority, b.order.requester].some((x) => x?.toLowerCase().includes(s))));
  }, [inTab, q, triage]);
  const counts = useMemo(() => ({ pending: briefs.filter((b) => b.status === "pending").length, approved: briefs.filter((b) => b.status === "approved").length }), [briefs]);
  return { q, setQ, show, setShow: (s: Show) => { setShow(s); setTriage("all"); }, triage, setTriage, inTab, rows, counts };
}
type Filter = ReturnType<typeof useFilter>;

function TriageButtons({ f, compact }: { f: Filter; compact?: boolean }) {
  return (
    <div className="flex overflow-hidden rounded-ctl border border-rule-strong bg-sheet" role="group" aria-label="Filter by urgency and contrast risk">
      {TRIAGE.map((t) => {
        const n = f.inTab.filter(t.test).length;
        const on = f.triage === t.key;
        return (
          <button key={t.key} onClick={() => f.setTriage(t.key)} aria-pressed={on} disabled={!n && !on}
            className={cx("flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border-l border-rule-strong px-2.5 text-meta font-semibold transition-colors first:border-l-0 disabled:cursor-default disabled:text-mute/60",
              on ? "bg-ink text-white" : "text-ink-2 hover:bg-hover")}>
            {compact ? t.short : <><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span></>}
            <span className={cx("font-medium", on ? "text-white/75" : "text-mute")}>{n}</span>
          </button>
        );
      })}
    </div>
  );
}

const statusTabs = (f: Filter) => [
  { key: "pending" as const, label: "Awaiting protocol", count: f.counts.pending },
  { key: "approved" as const, label: "Protocoled", count: f.counts.approved },
];
const emptyText = (f: Filter) => (f.q || f.triage !== "all" ? "No orders match these filters." : f.show === "pending" ? "Every order has a protocol." : "No orders protocoled yet.");

/** One order as a compact row: the open-order list on a desktop, and the whole worklist on a phone. */
function Row({ b, on, seen }: { b: Brief; on?: boolean; seen: boolean }) {
  const read = seen || b.status === "approved";
  const d = b.patient ? DECISION[b.patient.contrast] : null;
  return (
    <li>
      <a href={`#/queue/${encodeURIComponent(b.order.order_id)}`} aria-current={on ? "true" : undefined}
        className={cx("block border-b border-rule px-4 py-2.5 transition-colors", on ? "bg-sheet shadow-[inset_0_0_0_2px_var(--color-ink)]" : "hover:bg-hover")}>
        <div className="flex items-baseline gap-2">
          <span className={cx("min-w-0 flex-1 truncate", read && !on ? "font-medium" : "font-bold")}>{b.patient?.name ?? "…"}</span>
          <span className="shrink-0 text-meta text-mute">{b.patient?.age != null ? `${b.patient.age} ${sexShort(b.patient.sex)}` : ""}</span>
        </div>
        <ExamName text={b.order.text} className="line-clamp-2 text-ink-2" />
        <div className="mt-1 flex items-center gap-1.5 text-meta text-mute">
          <PriorityFlag priority={b.order.priority} />
          {b.status === "approved" ? <Flag tone="ok">Protocoled</Flag> : d && (d.tone === "risk" || d.tone === "warn") ? <Flag tone={d.tone}>{contrastShort(b)}</Flag> : null}
          <span className="ml-auto">eGFR <Egfr b={b} /></span>
        </div>
      </a>
    </li>
  );
}

/* ================================================================ full table (nothing open) */

function Table({ f, loading, total, opened, onOpen }: { f: Filter; loading: boolean; total: number; opened: Set<string>; onOpen: (oid: string) => void }) {
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1360px] px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="mr-auto min-w-0">
            <h1 className="text-title font-extrabold tracking-[-0.02em]">Protocoling worklist</h1>
            <p className="text-ui text-mute">CT orders waiting for a radiologist's protocol. Contrast safety is already checked on every record. <a href="#/about" className="whitespace-nowrap font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:text-ink">New here? Take the four-step tour</a></p>
          </div>
          <SearchInput value={f.q} onChange={f.setQ} placeholder="Search patient, exam or reason" label="Search orders" className="w-72 max-w-full" />
        </div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-rule">
          <Tabs items={statusTabs(f)} value={f.show} onChange={f.setShow} label="Order status" />
          <div className="mb-1.5 max-w-full overflow-x-auto"><TriageButtons f={f} /></div>
        </div>

        <Card className="mt-4 overflow-hidden sm:hidden">
          <ul>
            {loading && !total && [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="border-b border-rule px-4 py-3"><Skeleton className="h-12" /></li>)}
            {f.rows.map((b) => <Row key={b.order.order_id} b={b} seen={opened.has(b.order.order_id)} />)}
            {!loading && !f.rows.length && <li><Empty title={emptyText(f)} icon={<ClipboardCheck className="size-6" />} /></li>}
          </ul>
        </Card>
        <Card className="mt-4 hidden overflow-hidden sm:block">
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full min-w-[640px] table-fixed text-ui">
              <colgroup>
                <col className="w-[200px] lg:w-[230px]" /><col /><col className="hidden w-[230px] xl:table-column" /><col className="w-[64px]" /><col className="w-[184px]" /><col className="w-[40px]" />
              </colgroup>
              <thead className="border-b border-rule bg-panel text-left text-meta text-mute">
                <tr>
                  <th className="px-4 py-2 font-semibold">Patient</th>
                  <th className="px-2 py-2 font-semibold">Exam and reason</th>
                  <th className="hidden px-2 py-2 font-semibold xl:table-cell">Ordered from</th>
                  <th className="px-2 py-2 text-right font-semibold">eGFR</th>
                  <th className="px-3 py-2 font-semibold">IV contrast</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {loading && !total && [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <tr key={i} className="border-b border-rule"><td colSpan={6} className="px-4 py-3.5"><Skeleton className="h-6" /></td></tr>)}
                {f.rows.map((b, i) => {
                  const seen = opened.has(b.order.order_id) || b.status === "approved";
                  return (
                    <tr key={b.order.order_id} onClick={() => onOpen(b.order.order_id)} style={{ "--i": Math.min(i, 16) } as CSSProperties} className="row-in group cursor-pointer border-b border-rule align-top transition-colors last:border-b-0 hover:bg-panel">
                      <td className="px-4 py-2.5">
                        <a href={`#/queue/${encodeURIComponent(b.order.order_id)}`} onClick={(e) => e.stopPropagation()} className={cx("block truncate text-ink", seen ? "font-medium" : "font-bold")}>
                          {b.patient?.name ?? <Skeleton className="h-4 w-28" />}
                        </a>
                        <div className="text-meta text-mute">{b.patient?.age != null ? `${b.patient.age} ${sexShort(b.patient.sex)}` : ""}{seen && b.status === "pending" ? " · opened" : ""}</div>
                      </td>
                      <td className="px-2 py-2.5">
                        <div className="flex items-start gap-2"><span className="mt-px empty:hidden"><PriorityFlag priority={b.order.priority} /></span><ExamName text={b.order.text} className="min-w-0 font-semibold" /></div>
                        <div className="line-clamp-2 text-meta text-mute">{b.order.reason}</div>
                      </td>
                      <td className="hidden px-2 py-2.5 text-meta text-mute xl:table-cell"><div className="truncate text-ink-2">{b.order.setting}</div><div className="truncate">{b.order.requester}</div></td>
                      <td className="px-2 py-2.5 text-right"><Egfr b={b} /></td>
                      <td className="px-3 py-2.5">{b.status === "approved" ? <Flag tone="ok">Protocoled</Flag> : <ContrastCheck b={b} />}</td>
                      <td className="py-2.5 pr-3 text-right"><ChevronRight className="ml-auto size-4 text-rule-strong transition-colors group-hover:text-ink" aria-hidden /></td>
                    </tr>
                  );
                })}
                {!loading && !f.rows.length && <tr><td colSpan={6}><Empty title={emptyText(f)} icon={<ClipboardCheck className="size-6" />} /></td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ================================================================ compact list (an order is open) */

function List({ f, oid, opened, onOpen }: { f: Filter; oid: string; opened: Set<string>; onOpen: (oid: string | null) => void }) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" }); }, [oid]);
  return (
    <aside className="hidden w-[340px] shrink-0 flex-col border-r border-rule bg-panel lg:flex min-[1440px]:w-[380px]" aria-label="Worklist">
      <div className="space-y-2.5 px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between">
          <h1 className="text-lead font-extrabold tracking-[-0.01em]">Worklist</h1>
          <button onClick={() => onOpen(null)} className="cursor-pointer text-meta font-semibold text-ink-2 underline decoration-rule-strong underline-offset-[3px] hover:decoration-ink">Full table</button>
        </div>
        <SearchInput value={f.q} onChange={f.setQ} placeholder="Search patient, exam or reason" label="Search orders" />
        <TriageButtons f={f} compact />
      </div>
      <Tabs items={statusTabs(f)} value={f.show} onChange={f.setShow} label="Order status" className="border-b border-rule px-4" />
      <ul ref={ref} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {f.rows.map((b) => <Row key={b.order.order_id} b={b} on={b.order.order_id === oid} seen={opened.has(b.order.order_id)} />)}
        {!f.rows.length && <li><Empty title={emptyText(f)} /></li>}
      </ul>
      <div className="border-t border-rule px-4 py-2 text-meta text-mute"><kbd className="code rounded-[2px] border border-rule-strong bg-sheet px-1">J</kbd> <kbd className="code rounded-[2px] border border-rule-strong bg-sheet px-1">K</kbd> next and previous order</div>
    </aside>
  );
}

/* ================================================================ the open order */

function Workspace({ brief, position, onPrev, onNext, onBack, onChart, plugin, setup }: {
  brief: Brief; position: string; onPrev: (() => void) | null; onNext: (() => void) | null; onBack: () => void; onChart: (pid: string) => void;
  setup?: boolean;
  plugin: { cache: Map<string, RecResult>; setCache: (id: string, r: RecResult) => void; onBriefChange: (b: Brief) => void; onPassages: (p: Record<string, Passage>) => void };
}) {
  const info = usePatientContrast(brief.order.patient_id);
  useEffect(() => { if (info) plugin.onPassages(info.passages); }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = info?.patient.patient_id === brief.order.patient_id ? info.patient : null;
  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label="Open order">
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-rule bg-panel px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
        <IconButton label="Back to the worklist" onClick={onBack} className="-ml-1 lg:hidden"><ArrowLeft className="size-4" /></IconButton>
        <div className="min-w-0">
          {/* a phone has room for two lines of name: the patient is never cut to "Evander Lind…" */}
          <div className="text-lead font-extrabold leading-tight tracking-[-0.015em] max-sm:line-clamp-2 sm:truncate">{brief.patient?.name ?? "…"}</div>
          <div className="truncate text-meta text-mute">
            {brief.patient?.age != null ? `${brief.patient.age} y · ${brief.patient.sex ?? ""}` : ""}
            {p?.birth_date ? ` · DOB ${p.birth_date}` : ""}
          </div>
        </div>
        </div>
        <div className="order-2 w-full min-[1440px]:order-none min-[1440px]:w-auto">{p ? <PatientFacts p={p} /> : <Skeleton className="h-9 w-64" />}</div>
        <div className="order-1 ml-auto flex shrink-0 items-center gap-1 min-[1440px]:order-none">
          <span className="mr-1 hidden whitespace-nowrap text-meta text-mute sm:inline">{position}</span>
          <IconButton label="Previous order (K)" onClick={onPrev ?? undefined} disabled={!onPrev}><ChevronUp className="size-4" /></IconButton>
          <IconButton label="Next order (J)" onClick={onNext ?? undefined} disabled={!onNext}><ChevronDown className="size-4" /></IconButton>
          <Button size="sm" className="ml-2" onClick={() => onChart(brief.order.patient_id)}><span className="sm:hidden">Chart</span><span className="hidden sm:inline">Open chart</span></Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 sm:p-3">
        {/* the key includes the view asked for, so "#/queue/<order>/setup" opens the setup even when the order is already open */}
        <PluginPanel key={`${brief.order.order_id}${setup ? ":setup" : ""}`} brief={brief} preContrast={info?.contrast ?? null} onNext={onNext} initialTab={setup ? "console" : "rec"} {...plugin} />
      </div>
    </section>
  );
}

export function Worklist({ briefs, loading, oid, setup, opened, onOpen, onChart, cache, setCache, onBriefChange, onPassages }: {
  briefs: Brief[]; loading: boolean; oid?: string; setup?: boolean; opened: Set<string>;
  onOpen: (oid: string | null) => void; onChart: (pid: string) => void;
  cache: Map<string, RecResult>; setCache: (id: string, r: RecResult) => void; onBriefChange: (b: Brief) => void; onPassages: (p: Record<string, Passage>) => void;
}) {
  const f = useFilter(briefs);
  const brief = oid ? briefs.find((b) => b.order.order_id === oid) : undefined;
  // the open order always has a place in the sequence, even when a filter or an approval took it out of the list
  const seq = useMemo(() => (brief && !f.rows.includes(brief) ? [brief, ...f.rows] : f.rows), [f.rows, brief]);
  const i = brief ? seq.indexOf(brief) : -1;
  const prev = i > 0 ? seq[i - 1] : null;
  const next = i >= 0 && i < seq.length - 1 ? seq[i + 1] : null;

  useEffect(() => {
    if (!oid) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || document.querySelector('[role="dialog"]')) return;
      if (e.key === "j" && next) onOpen(next.order.order_id);
      else if (e.key === "k" && prev) onOpen(prev.order.order_id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [oid, next, prev, onOpen]);

  if (!oid) return <Table f={f} loading={loading} total={briefs.length} opened={opened} onOpen={onOpen} />;
  return (
    <div className="flex h-full">
      <List f={f} oid={oid} opened={opened} onOpen={onOpen} />
      {brief ? (
        <Workspace brief={brief} position={`${i + 1} of ${seq.length}`}
          onPrev={prev ? () => onOpen(prev.order.order_id) : null} onNext={next ? () => onOpen(next.order.order_id) : null}
          onBack={() => onOpen(null)} onChart={onChart} setup={setup} plugin={{ cache, setCache, onBriefChange, onPassages }} />
      ) : (
        <div className="grid flex-1 place-items-center">
          {loading ? <Skeleton className="h-40 w-[min(520px,80%)]" /> : (
            <Empty title="This order is not on the worklist." icon={<ClipboardCheck className="size-6" />}>
              It may have been cancelled. <button onClick={() => onOpen(null)} className="cursor-pointer font-semibold text-ink underline underline-offset-[3px]">Back to the worklist</button>
            </Empty>
          )}
        </div>
      )}
    </div>
  );
}
