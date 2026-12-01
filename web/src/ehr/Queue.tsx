// Radiology protocoling queue: every CT order across patients, most urgent first, with the contrast
// check (fixed rules, no model) already run on each patient's record so risk is visible before opening.
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Brief } from "../api";
import { DECISION, egfrTone, sexShort, type Tone } from "../format";
import { Badge, Card, Skeleton, cx } from "../ui";
import { OrderMeta, ProtocolIQButton } from "./Chart";

const TEXT = { ok: "text-ok", warn: "text-warn", risk: "text-risk", info: "text-fg-2", neutral: "text-fg-2", accent: "text-accent" } as const;

type Triage = "all" | "stat" | "high_risk" | "attention";
const TRIAGE: { key: Triage; label: string; tone: Tone; test: (b: Brief) => boolean }[] = [
  { key: "all", label: "All", tone: "neutral", test: () => true },
  { key: "stat", label: "STAT", tone: "risk", test: (b) => b.order.priority === "stat" },
  { key: "high_risk", label: "Contrast high risk", tone: "risk", test: (b) => b.patient?.contrast === "high_risk" },
  { key: "attention", label: "Precautions or labs needed", tone: "warn", test: (b) => b.patient?.contrast === "precautions" || b.patient?.contrast === "needs_data" },
];

export function Queue({ briefs, loading, onOpen }: { briefs: Brief[]; loading: boolean; onOpen: (b: Brief) => void }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"pending" | "approved">("pending");
  const [triage, setTriage] = useState<Triage>("all");
  const inTab = useMemo(() => briefs.filter((b) => b.status === show), [briefs, show]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const t = TRIAGE.find((x) => x.key === triage)!;
    return inTab.filter((b) => t.test(b) && (!s || [b.order.text, b.order.reason, b.patient?.name, b.order.setting, b.order.priority, b.order.requester].some((x) => x?.toLowerCase().includes(s))));
  }, [inTab, q, triage]);
  const counts = { pending: briefs.filter((b) => b.status === "pending").length, approved: briefs.filter((b) => b.status === "approved").length };
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Radiology protocoling queue</h1>
          <p className="text-[13px] text-muted">CT orders waiting for a radiologist's protocol. Contrast safety is pre-checked on every record.</p>
        </div>
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient, exam, reason" aria-label="Search orders"
            className="h-9 w-64 max-w-full rounded-lg border border-line bg-white/[0.02] pl-9 pr-3 text-[13px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
        </label>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex rounded-lg border border-line p-0.5" role="tablist" aria-label="Order status">
          {(["pending", "approved"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={show === t} onClick={() => { setShow(t); setTriage("all"); }}
              className={cx("h-8 cursor-pointer rounded-md px-3 text-[12.5px] font-medium", show === t ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              {t === "pending" ? "Awaiting protocol" : "Protocoled"} <span className="num ml-1 text-subtle">{counts[t]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by urgency and contrast risk">
          {TRIAGE.map((t) => {
            const n = inTab.filter(t.test).length;
            const active = triage === t.key;
            return (
              <button key={t.key} onClick={() => setTriage(t.key)} aria-pressed={active} disabled={!n && !active}
                className={cx("inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-[12.5px] font-medium transition-colors disabled:cursor-default disabled:opacity-40",
                  active ? "border-line-strong bg-raised text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg")}>
                {t.key !== "all" && <span className={cx("size-1.5 rounded-full", t.tone === "risk" ? "bg-risk" : "bg-warn")} aria-hidden />}
                {t.label}
                <span className={cx("num", active ? "text-fg-2" : "text-subtle")}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-line text-left text-subtle">
              <tr>
                <th className="px-4 py-2.5 font-medium">Patient</th>
                <th className="px-2 py-2.5 font-medium">Exam ordered</th>
                <th className="hidden px-2 py-2.5 font-medium lg:table-cell">Reason</th>
                <th className="px-2 py-2.5 text-right font-medium">eGFR</th>
                <th className="hidden px-2 py-2.5 font-medium sm:table-cell">IV contrast</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {loading && !briefs.length && [0, 1, 2, 3, 4, 5].map((i) => <tr key={i}><td colSpan={6} className="px-4 py-3"><Skeleton className="h-5" /></td></tr>)}
              {rows.map((b) => {
                const d = b.patient ? DECISION[b.patient.contrast] : null;
                return (
                  <tr key={b.order.order_id} onClick={() => onOpen(b)} className="cursor-pointer border-b border-line transition-colors last:border-b-0 hover:bg-white/[0.025]">
                    <td className="px-4 py-3 align-top">
                      <div className="whitespace-nowrap font-medium">{b.patient?.name ?? <Skeleton className="h-4 w-28" />}</div>
                      <div className="text-[11.5px] text-subtle">{b.patient?.age != null ? `${b.patient.age}${sexShort(b.patient.sex)}` : ""}</div>
                    </td>
                    <td className="px-2 py-3 align-top">
                      <div>{b.order.text}</div>
                      <OrderMeta b={b} />
                      {/* on a phone the IV contrast column is hidden: keep anything that is not plain OK visible here */}
                      {d && (d.tone === "risk" || d.tone === "warn") && <Badge tone={d.tone} dot className="mt-1.5 sm:hidden">{d.label}</Badge>}
                    </td>
                    <td className="hidden max-w-[360px] px-2 py-3 align-top text-muted lg:table-cell">{b.order.reason}</td>
                    <td className="px-2 py-3 text-right align-top">
                      {b.patient ? <span className={cx("num", TEXT[egfrTone(b.patient.egfr)])}>{b.patient.egfr ? b.patient.egfr.value.toFixed(0) : "—"}</span> : ""}
                    </td>
                    <td className="hidden px-2 py-3 align-top sm:table-cell">
                      {d && <Badge tone={d.tone} dot={d.tone !== "neutral"}>{d.short}</Badge>}
                    </td>
                    <td className="px-4 py-3 text-right align-top">
                      {b.status === "approved" ? <Badge tone="ok" dot>Protocoled</Badge> : <ProtocolIQButton onClick={() => onOpen(b)} label="Protocol" />}
                    </td>
                  </tr>
                );
              })}
              {!loading && !rows.length && (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-muted">
                  {q || triage !== "all" ? "No orders match these filters." : show === "pending" ? "Every order has a protocol." : "No orders protocoled yet."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
