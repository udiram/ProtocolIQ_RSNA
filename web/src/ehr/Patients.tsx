// Patient list: everyone on the demo census, with the two things that matter before a contrast CT.
import { ChevronRight, UserRoundSearch } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import type { CensusPatient } from "../api";
import { egfrTone } from "../format";
import { Card, Empty, Flag, SearchInput, Skeleton, Tag, cx } from "../ui";

export function Patients({ patients, onPick }: { patients: CensusPatient[] | null; onPick: (pid: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => (patients ?? []).filter((p) => !q.trim() || (p.name ?? "").toLowerCase().includes(q.trim().toLowerCase())), [patients, q]);
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="mr-auto min-w-0">
          <h1 className="text-title font-extrabold tracking-[-0.02em]">Patients</h1>
          <p className="text-ui text-mute">{patients ? `${patients.length} synthetic patients, read from the SIIM FHIR server.` : "Loading the census…"}</p>
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Find a patient by name" label="Find a patient" className="w-72 max-w-full" />
      </div>
      <Card className="mt-4 overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[560px] table-fixed text-ui">
            <colgroup><col /><col className="w-[84px]" /><col className="w-[72px]" /><col className="w-[250px]" /><col className="w-[120px]" /><col className="w-[40px]" /></colgroup>
            <thead className="border-b border-rule bg-panel text-left text-meta text-mute">
              <tr>
                <th className="px-4 py-2 font-semibold">Name</th>
                <th className="px-2 py-2 font-semibold">Age, sex</th>
                <th className="px-2 py-2 text-right font-semibold">eGFR</th>
                <th className="px-4 py-2 font-semibold">Alerts</th>
                <th className="px-2 py-2 font-semibold">CT orders</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {!patients && [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <tr key={i} className="border-b border-rule"><td colSpan={6} className="px-4 py-3"><Skeleton className="h-5" /></td></tr>)}
              {list.map((p, i) => (
                <tr key={p.id} onClick={() => onPick(p.id)} style={{ "--i": Math.min(i, 16) } as CSSProperties} className="row-in group cursor-pointer border-b border-rule transition-colors last:border-b-0 hover:bg-panel">
                  <td className="px-4 py-2.5"><a href={`#/p/${encodeURIComponent(p.id)}/summary`} onClick={(e) => e.stopPropagation()} className="block truncate font-semibold">{p.name ?? <Skeleton className="h-4 w-32" />}</a></td>
                  <td className="px-2 py-2.5 text-ink-2">{p.age != null ? `${p.age} ${p.sex?.[0]?.toUpperCase() ?? ""}` : ""}</td>
                  <td className={cx("px-2 py-2.5 text-right font-semibold", !p.egfr && "font-normal text-mute")}>{p.egfr ? p.egfr.value.toFixed(0) : p.name ? "none" : ""}</td>
                  <td className="px-4 py-2.5"><span className="flex flex-wrap items-center gap-1.5">{p.contrast_allergy && <Flag tone="risk">Contrast allergy</Flag>}{p.egfr && egfrTone(p.egfr) === "risk" && <Flag tone="risk">eGFR below 30</Flag>}{p.egfr && egfrTone(p.egfr) === "warn" && <Flag tone="warn">eGFR below 45</Flag>}{p.source === "ehr" && <Tag>External EHR</Tag>}</span></td>
                  <td className="px-2 py-2.5">{p.pending > 0 ? <span className="font-semibold">{p.pending} awaiting</span> : p.orders > 0 ? <span className="text-mute">{p.orders} protocoled</span> : <span className="text-mute">None</span>}</td>
                  <td className="py-2.5 pr-3"><ChevronRight className="ml-auto size-4 text-rule-strong transition-colors group-hover:text-ink" aria-hidden /></td>
                </tr>
              ))}
              {patients && !list.length && <tr><td colSpan={6}><Empty title={`No patient matches “${q.trim()}”.`} icon={<UserRoundSearch className="size-6" />}>Check the spelling, or clear the search to see everyone.</Empty></td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
