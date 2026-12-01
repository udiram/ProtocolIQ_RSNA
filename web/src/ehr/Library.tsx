// Protocol library: browse every UW protocol and ask grounded questions across the UW protocols,
// the ACR Appropriateness Criteria and the ACR Manual on Contrast Media.
import { BookOpen, MessageSquareText, MonitorCog, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Passage, ProtocolRef } from "../api";
import { Chat } from "../chat/Chat";
import { ScannerConsole } from "../plugin/Console";
import { Button, Card, Sheet, Skeleton, cx } from "../ui";

interface Proto extends ProtocolRef { indications: string; program_ready: boolean }

const FAMILIES: [string, RegExp][] = [
  ["All", /./],
  ["Head & neck", /brain|head|stroke|orbit|sinus|facial|temporal|pituitary|neck|dental|cervical/i],
  ["Chest & cardiac", /chest|ctpa|lung|cardiac|coronary|tavr|aort|thorac|watchman/i],
  ["Abdomen & pelvis", /abd|pelvis|liver|pancrea|kidney|renal|adrenal|colon|bowel|enterog|urog|mesent/i],
  ["Trauma", /trauma/i],
  ["MSK & spine", /spine|shoulder|knee|ankle|wrist|hip|elbow|extremit|bony|foot|hand/i],
];

export function Library({ onPassages }: { onPassages: (p: Record<string, Passage>) => void }) {
  const [protos, setProtos] = useState<Proto[] | null>(null);
  const [q, setQ] = useState("");
  const [fam, setFam] = useState("All");
  const [peds, setPeds] = useState(false);
  const [open, setOpen] = useState<Proto | null>(null);
  const [seed, setSeed] = useState<{ q: string; n: number } | null>(null);

  useEffect(() => { fetch("/api/protocols").then((r) => r.json()).then(setProtos).catch(() => setProtos([])); }, []);
  const list = useMemo(() => {
    const re = FAMILIES.find(([k]) => k === fam)![1];
    const s = q.trim().toLowerCase();
    return (protos ?? []).filter((p) => (peds || !/^peds\b/i.test(p.name)) && re.test(p.name) && (!s || `${p.name} ${p.indications}`.toLowerCase().includes(s)));
  }, [protos, q, fam, peds]);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[minmax(320px,420px)_1fr]">
      {/* protocol list */}
      <section className="flex min-h-0 flex-col border-b border-line lg:border-b-0 lg:border-r" aria-label="UW protocols">
        <div className="space-y-2.5 border-b border-line p-4">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Protocol library</h1>
            <p className="text-[12.5px] text-muted">UW/GE CT Protocols, Revolution Apex Elite v11 · {protos?.length ?? "…"} protocols</p>
          </div>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search protocols or indications" aria-label="Search protocols"
              className="h-9 w-full rounded-lg border border-line bg-white/[0.02] pl-9 pr-3 text-[13px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {FAMILIES.map(([k]) => (
              <button key={k} onClick={() => setFam(k)} aria-pressed={fam === k}
                className={cx("h-7 cursor-pointer rounded-full px-2.5 text-[12px] transition-colors", fam === k ? "bg-raised text-fg ring-1 ring-line-strong" : "text-muted hover:text-fg")}>{k}</button>
            ))}
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[12px] text-muted">
              <input type="checkbox" checked={peds} onChange={(e) => setPeds(e.target.checked)} className="accent-[#6ea8ff]" /> Pediatric
            </label>
          </div>
        </div>
        <ul className="scroll-thin max-h-[40vh] min-h-0 flex-1 divide-y divide-line overflow-y-auto lg:max-h-none">
          {!protos && [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="p-4"><Skeleton className="h-10" /></li>)}
          {list.map((p) => (
            <li key={p.id}>
              <button onClick={() => setOpen(p)} className="w-full cursor-pointer px-4 py-3 text-left transition-colors hover:bg-white/[0.03]">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 text-[13.5px] font-medium leading-snug">{p.name}</span>
                  <span className="num shrink-0 text-[11px] text-subtle">#{p.ge_numbers.split("/")[0]}</span>
                </div>
                {p.indications && <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{p.indications}</p>}
              </button>
            </li>
          ))}
          {protos && !list.length && <li className="p-6 text-center text-[13px] text-muted">No protocols match.</li>}
        </ul>
      </section>

      {/* chat */}
      <section className="flex min-h-0 flex-col p-4 sm:p-6" aria-label="Ask the protocol documents">
        <Chat
          key="library"
          endpoint="/api/chat/docs"
          onPassages={onPassages}
          seed={seed}
          placeholder="Ask about any protocol, ACR rating or contrast rule…"
          intro={
            <Card className="p-5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-accent"><MessageSquareText className="size-4" /> Ask the protocol documents</div>
              <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">
                Answers come from three sources and cite them sentence by sentence: the <b className="font-medium text-fg">UW/GE CT protocols</b> (scanner settings, timing, contrast),
                the <b className="font-medium text-fg">ACR Appropriateness Criteria</b> (which exam), and the <b className="font-medium text-fg">ACR Manual on Contrast Media</b> (contrast safety).
              </p>
            </Card>
          }
          suggestions={[
            "What are the scan phases and delays for the UW pancreas protocol?",
            "What noise index and slice thickness does the routine chest protocol use?",
            "When should a patient with a prior contrast reaction be premedicated?",
            "How is the stroke protocol set up, and what is the CTA timing?",
            "How does ACR rate CT for suspected appendicitis?",
            "Can a patient on metformin with eGFR 25 get IV contrast?",
          ]}
        />
      </section>

      <Sheet open={!!open} onClose={() => setOpen(null)} side="right"
        title={<span className="flex items-center gap-2"><MonitorCog className="size-4 text-accent" />{open?.name}</span>}
        footer={open && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-subtle">GE #{open.ge_numbers} · UW manual pp. {open.first_page}–{open.last_page}</span>
            <Button size="sm" variant="primary" icon={<BookOpen className="size-3.5" />}
              onClick={() => { setSeed({ q: `Summarize the UW "${open.name}" protocol: indications, oral and IV contrast, scan phases and timing, and key scanner settings.`, n: Date.now() }); setOpen(null); }}>
              Ask about this protocol
            </Button>
          </div>
        )}>
        {open && (
          <div className="-mx-5 -my-5">
            <ScannerConsole protocol={open} register={(p) => onPassages({ [p.id]: p })} />
          </div>
        )}
      </Sheet>
    </div>
  );
}
