// Radiology protocoling queue: every CT order across patients, awaiting protocol first.
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Brief } from "../api";
import { egfrTone, sexShort } from "../format";
import { Badge, Card, Skeleton, cx } from "../ui";
import { OrderMeta, ProtocolIQButton } from "./Chart";

const TEXT = { ok: "text-ok", warn: "text-warn", risk: "text-risk", info: "text-fg-2", neutral: "text-fg-2", accent: "text-accent" } as const;

export function Queue({ briefs, loading, onOpen }: { briefs: Brief[]; loading: boolean; onOpen: (b: Brief) => void }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"pending" | "approved">("pending");
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return briefs.filter((b) => b.status === show && (!s || [b.order.text, b.order.reason, b.patient?.name, b.order.setting, b.order.priority].some((x) => x?.toLowerCase().includes(s))));
  }, [briefs, q, show]);
  const counts = { pending: briefs.filter((b) => b.status === "pending").length, approved: briefs.filter((b) => b.status === "approved").length };
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Radiology protocoling queue</h1>
          <p className="text-[13px] text-muted">CT orders signed by clinicians, waiting for a radiologist's protocol.</p>
        </div>
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search orders"
            className="h-9 w-56 rounded-lg border border-line bg-white/[0.02] pl-9 pr-3 text-[13px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
        </label>
        <div className="flex rounded-lg border border-line p-0.5" role="tablist">
          {(["pending", "approved"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={show === t} onClick={() => setShow(t)}
              className={cx("h-8 cursor-pointer rounded-md px-3 text-[12.5px] font-medium", show === t ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              {t === "pending" ? "Awaiting protocol" : "Protocoled"} <span className="num ml-1 text-subtle">{counts[t]}</span>
            </button>
          ))}
        </div>
      </div>
      <Card className="overflow-hidden">
        <table className="w-full text-[13px]">
          <thead className="border-b border-line text-left text-subtle">
            <tr>
              <th className="px-4 py-2.5 font-medium">Patient</th>
              <th className="px-2 py-2.5 font-medium">Exam ordered</th>
              <th className="hidden px-2 py-2.5 font-medium lg:table-cell">Reason</th>
              <th className="px-2 py-2.5 font-medium">eGFR</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {loading && [0, 1, 2, 3].map((i) => <tr key={i}><td colSpan={5} className="px-4 py-3"><Skeleton className="h-5" /></td></tr>)}
            {rows.map((b) => (
              <tr key={b.order.order_id} onClick={() => onOpen(b)} className="cursor-pointer border-b border-line transition-colors last:border-b-0 hover:bg-white/[0.025]">
                <td className="px-4 py-3 align-top">
                  <div className="font-medium">{b.patient?.name ?? "…"}</div>
                  <div className="text-[11.5px] text-subtle">{b.patient?.age != null ? `${b.patient.age}${sexShort(b.patient.sex)}` : ""}</div>
                </td>
                <td className="px-2 py-3 align-top">
                  <div>{b.order.text}</div>
                  <OrderMeta b={b} />
                </td>
                <td className="hidden max-w-[360px] px-2 py-3 align-top text-muted lg:table-cell">{b.order.reason}</td>
                <td className="px-2 py-3 align-top">
                  {b.patient ? <span className={cx("num", TEXT[egfrTone(b.patient.egfr)])}>{b.patient.egfr ? b.patient.egfr.value.toFixed(0) : "—"}</span> : ""}
                </td>
                <td className="px-4 py-3 text-right align-top">
                  {b.status === "approved" ? <Badge tone="ok" dot>Protocoled</Badge> : <ProtocolIQButton onClick={() => onOpen(b)} label="Protocol" />}
                </td>
              </tr>
            ))}
            {!loading && !rows.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-muted">{q ? "No orders match." : "Nothing here."}</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
