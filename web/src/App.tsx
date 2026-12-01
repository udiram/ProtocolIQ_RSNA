// Demo EHR shell ("Cedar EHR") with the ProtocolIQ plugin docked on the right.
//   #/queue                      radiology protocoling queue
//   #/p/:pid/:tab                patient chart (summary | results | imaging | orders)
//   #/p/:pid/orders/:oid         chart + ProtocolIQ open on that order
//   #/order/:oid                 deep link (e.g. from an outside EHR's CDS card)
import { BookOpen, ClipboardList, Info, Lock, Search, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type Brief, type CensusPatient, type Passage, type RecResult } from "./api";
import { About } from "./About";
import { Chart, usePatientContrast, type ChartTab } from "./ehr/Chart";
import { Queue } from "./ehr/Queue";
import { Library } from "./ehr/Library";
import { egfrTone, sexShort } from "./format";
import { PIQLogo, PluginPanel } from "./plugin/Plugin";
import { SourceDrawer } from "./SourceDrawer";
import { Button, Skeleton, SourceContext, cx, type SourceRequest } from "./ui";

type Route = { view: "queue" } | { view: "library" } | { view: "about" } | { view: "chart"; pid: string; tab: ChartTab; oid?: string } | { view: "order"; oid: string };

function parse(): Route {
  const h = decodeURIComponent(location.hash.replace(/^#/, ""));
  let m = h.match(/^\/p\/([^/]+)\/orders\/(.+)$/);
  if (m) return { view: "chart", pid: m[1], tab: "orders", oid: m[2] };
  if (h === "/library") return { view: "library" };
  if (h === "/about") return { view: "about" };
  m = h.match(/^\/p\/([^/]+)(?:\/(summary|results|imaging|orders|ask))?$/);
  if (m) return { view: "chart", pid: m[1], tab: (m[2] as ChartTab) ?? "summary" };
  m = h.match(/^\/order\/(.+)$/);
  if (m) return { view: "order", oid: m[1] };
  return { view: "queue" };
}

function go(r: Route) {
  location.hash = r.view === "queue" ? "#/queue" : r.view === "library" ? "#/library" : r.view === "about" ? "#/about" : r.view === "order" ? `#/order/${r.oid}`
    : r.oid ? `#/p/${encodeURIComponent(r.pid)}/orders/${encodeURIComponent(r.oid)}` : `#/p/${encodeURIComponent(r.pid)}/${r.tab}`;
}

function useRoute(): Route {
  const [r, setR] = useState<Route>(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}

function EhrMark() {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 28 28" className="size-7" aria-hidden>
        <rect width="28" height="28" rx="7" fill="#1e1f26" stroke="#343641" />
        <path d="M14 6l5 8h-3l3 6h-10l3-6h-3z" fill="#c8cbd4" />
      </svg>
      <div className="hidden leading-tight sm:block">
        <div className="whitespace-nowrap text-[14px] font-semibold tracking-tight">Cedar EHR</div>
        <div className="text-[10.5px] text-subtle">Demo hospital · synthetic patients</div>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.login(pw); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="grid min-h-full place-items-center px-4">
      <form onSubmit={submit} className="rise w-full max-w-[380px] text-center">
        <div className="flex items-center justify-center gap-3"><PIQLogo size={34} /></div>
        <h1 className="mt-6 text-[28px] font-semibold leading-tight tracking-[-0.03em]">
          Protocol<span className="text-accent">IQ</span>
        </h1>
        <p className="mt-2 text-[14px] text-muted">CT protocoling inside the EHR: the right exam, safe contrast and the scanner setup, each cited to its source.</p>
        <label className="relative mt-8 block text-left">
          <span className="sr-only">Team password</span>
          <Lock className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Team password" autoComplete="current-password"
            className="h-12 w-full rounded-full border border-line-strong bg-white/[0.03] pl-11 pr-4 text-[15px] placeholder:text-subtle focus:border-accent/60 focus:outline-none" />
        </label>
        {err && <p className="mt-3 text-[13px] text-risk">{err}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!pw}>Enter</Button>
      </form>
    </div>
  );
}

const TEXT = { ok: "text-ok", warn: "text-warn", risk: "text-risk", info: "text-fg-2", neutral: "text-fg-2", accent: "text-accent" } as const;

function Census({ patients, active, onPick }: { patients: CensusPatient[] | null; active: string | null; onPick: (pid: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => (patients ?? []).filter((p) => !q || (p.name ?? "").toLowerCase().includes(q.toLowerCase())), [patients, q]);
  const listRef = useRef<HTMLUListElement>(null);
  const known = !!patients?.some((p) => p.id === active);
  // keep the open patient in view (deep links and queue rows can open someone far down the list)
  useEffect(() => {
    if (active && known) listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, known]);
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2.5 px-3 pb-2 pt-4">
        <div className="flex items-center gap-2 px-1 text-[11.5px] font-medium uppercase tracking-[0.08em] text-subtle"><Users className="size-3.5" /> Patients <span className="num">{patients?.length ?? ""}</span></div>
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-subtle" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a patient" aria-label="Find a patient"
            className="h-8 w-full rounded-lg border border-line bg-white/[0.02] pl-8 pr-2 text-[13px] placeholder:text-subtle focus:border-line-strong focus:outline-none" />
        </label>
      </div>
      <ul ref={listRef} className="scroll-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
        {!patients && [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="px-2 py-2"><Skeleton className="h-9" /></li>)}
        {patients && !list.length && <li className="px-3 py-6 text-center text-[12.5px] text-subtle">No patient matches “{q}”.</li>}
        {list.map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p.id)} aria-current={active === p.id ? "true" : undefined}
              className={cx("flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", active === p.id ? "bg-raised ring-1 ring-line-strong" : "hover:bg-white/[0.035]")}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{p.name ?? <Skeleton className="h-3.5 w-24" />}</div>
                <div className="flex flex-wrap items-center gap-x-1.5 whitespace-nowrap text-[11.5px] text-subtle">
                  {p.age != null && <span>{p.age}{sexShort(p.sex)}</span>}
                  <span className={cx("num", TEXT[egfrTone(p.egfr)])}>{p.egfr ? `eGFR ${p.egfr.value.toFixed(0)}` : p.name ? "no eGFR" : ""}</span>
                  {p.contrast_allergy && <span className="text-risk">· contrast allergy</span>}
                  {p.source === "ehr" && <span>· external EHR</span>}
                </div>
              </div>
              {p.pending > 0 && <span className="num shrink-0 rounded-full bg-warn/15 px-1.5 text-[11px] text-warn" title="CT orders awaiting protocol">{p.pending}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const route = useRoute();
  const [census, setCensus] = useState<CensusPatient[] | null>(null);
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<SourceRequest | null>(null);
  const [passages, setPassages] = useState<Record<string, Passage>>({});
  const [fhir, setFhir] = useState<"live" | "snapshot" | "unknown">("unknown");
  const cache = useRef(new Map<string, RecResult>());
  const polls = useRef(0);

  const load = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([api.census(), api.orders()]);
      setCensus(c); setBriefs(b); setAuth("in");
      api.status().then((s) => setFhir(s.fhir)).catch(() => {});
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuth("out");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { api.session().then((s) => (s.authed ? load() : setAuth("out"))).catch(() => load()); }, [load]);

  // patient records load on the server in the background: poll until every row is filled, then every 30 s
  useEffect(() => {
    if (auth !== "in") return;
    const incomplete = (census ?? []).some((p) => !p.name) || briefs.some((b) => !b.patient);
    const t = setTimeout(() => { polls.current += 1; load(); }, incomplete && polls.current < 40 ? 1200 : 30_000);
    return () => clearTimeout(t);
  }, [auth, census, briefs, load]);

  // deep link #/order/:oid -> the patient's chart with the plugin open
  useEffect(() => {
    if (route.view !== "order") return;
    const b = briefs.find((x) => x.order.order_id === route.oid);
    if (b) go({ view: "chart", pid: b.order.patient_id, tab: "orders", oid: b.order.order_id });
    else if (!loading) load();
  }, [route, briefs, loading, load]);

  const setCache = useCallback((id: string, r: RecResult) => {
    cache.current.set(id, r);
    setPassages((s) => ({ ...s, ...r.passages }));
  }, []);
  const addPassages = useCallback((p: Record<string, Passage>) => setPassages((s) => ({ ...s, ...p })), []);
  const updateBrief = useCallback((b: Brief) => setBriefs((all) => all.map((x) => (x.order.order_id === b.order.order_id ? b : x))), []);

  const pid = route.view === "chart" ? route.pid : null;
  const oid = route.view === "chart" ? route.oid : undefined;
  const patientOrders = useMemo(() => briefs.filter((b) => b.order.patient_id === pid), [briefs, pid]);
  const openBrief = oid ? briefs.find((b) => b.order.order_id === oid) : undefined;
  const patientInfo = usePatientContrast(openBrief ? openBrief.order.patient_id : null);
  useEffect(() => { if (patientInfo) addPassages(patientInfo.passages); }, [patientInfo, addPassages]);
  const passage = source?.passageId ? passages[source.passageId] : undefined;
  const pending = briefs.filter((b) => b.status === "pending").length;

  if (auth === "checking") return <div className="grid h-full place-items-center"><PIQLogo size={30} /></div>;
  if (auth === "out") return <Login onDone={() => { setLoading(true); load(); }} />;

  return (
    <SourceContext.Provider value={setSource}>
      <div className="flex h-full flex-col">
        <header className="z-30 flex h-13 shrink-0 items-center gap-3 border-b border-line bg-panel px-4 sm:gap-5">
          <button onClick={() => go({ view: "queue" })} className="cursor-pointer" aria-label="Cedar EHR home"><EhrMark /></button>
          <nav className="flex items-center gap-1" aria-label="Main">
            <button onClick={() => go({ view: "queue" })}
              className={cx("flex h-8 cursor-pointer items-center gap-2 rounded-lg px-3 text-[13px] font-medium", route.view === "queue" ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              <ClipboardList className="size-4" /> <span className="hidden sm:inline">Protocoling queue</span><span className="sm:hidden">Queue</span> {pending > 0 && <span className="num rounded-full bg-warn/15 px-1.5 text-[11px] text-warn">{pending}</span>}
            </button>
            <button onClick={() => go({ view: "library" })}
              className={cx("flex h-8 cursor-pointer items-center gap-2 rounded-lg px-3 text-[13px] font-medium", route.view === "library" ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              <BookOpen className="size-4" /> <span className="hidden sm:inline">Protocol library</span><span className="sm:hidden">Library</span>
            </button>
            <button onClick={() => go({ view: "about" })}
              className={cx("flex h-8 cursor-pointer items-center gap-2 rounded-lg px-3 text-[13px] font-medium", route.view === "about" ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              <Info className="size-4" /> <span className="hidden sm:inline">Overview</span>
            </button>
          </nav>
          <div className="ml-auto flex items-center gap-4 text-[12px] text-muted">
            <span className="hidden items-center gap-2 sm:flex" title={fhir === "snapshot" ? "The SIIM server is not answering: patient data comes from the saved snapshot" : "Patient data is read live from the SIIM FHIR R5 server"}>
              <span className={cx("size-1.5 rounded-full", fhir === "snapshot" ? "bg-warn" : "bg-ok")} /> SIIM FHIR R5{fhir === "snapshot" ? " · snapshot" : fhir === "live" ? " · live" : ""}
            </span>
            <span className="hidden items-center gap-2 rounded-full border border-accent/30 bg-accent/[0.06] px-2.5 py-1 text-accent md:flex"><PIQLogo size={14} /> ProtocolIQ connected</span>
            <span className="hidden lg:inline">Dr. Demo · Radiology</span>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className={cx("w-[248px] shrink-0 border-r border-line bg-panel", "hidden md:block")}>
            <Census patients={census} active={pid} onPick={(p) => go({ view: "chart", pid: p, tab: "summary" })} />
          </aside>

          <main className={cx("scroll-thin min-w-0 flex-1", route.view === "library" ? "overflow-hidden" : "overflow-y-auto")}>
            {route.view === "library" && <Library onPassages={addPassages} />}
            {route.view === "about" && <About />}
            {route.view === "queue" && (
              <Queue briefs={briefs} loading={loading} onOpen={(b) => go({ view: "chart", pid: b.order.patient_id, tab: "orders", oid: b.order.order_id })} />
            )}
            {route.view === "chart" && (
              <Chart pid={route.pid} tab={route.tab} orders={patientOrders}
                onTab={(t) => go({ view: "chart", pid: route.pid, tab: t })}
                onPassages={addPassages}
                onOpenOrder={(o) => go({ view: "chart", pid: route.pid, tab: "orders", oid: o })}
                onSigned={(b) => { setBriefs((all) => [b, ...all]); load(); go({ view: "chart", pid: route.pid, tab: "orders", oid: b.order.order_id }); }}
                onCancelled={(o) => { setBriefs((all) => all.filter((x) => x.order.order_id !== o)); if (oid === o) go({ view: "chart", pid: route.pid, tab: "orders" }); load(); }} />
            )}
            {route.view === "order" && <div className="p-8 text-[14px] text-muted">Opening the order…</div>}
          </main>

          {openBrief && (
            <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[min(600px,46vw)] lg:shrink-0 lg:border-l lg:border-accent/25">
              <div className="absolute inset-0 bg-black/50 lg:hidden" onClick={() => go({ view: "chart", pid: openBrief.order.patient_id, tab: "orders" })} />
              <div className="slide-in absolute inset-y-0 right-0 w-full max-w-[600px] lg:static lg:h-full lg:max-w-none">
                <PluginPanel key={openBrief.order.order_id} brief={openBrief} patientName={openBrief.patient?.name ?? ""}
                  preContrast={patientInfo?.contrast ?? null} cache={cache.current} setCache={setCache}
                  onBriefChange={updateBrief} onPassages={addPassages}
                  onClose={() => go({ view: "chart", pid: openBrief.order.patient_id, tab: "orders" })} />
              </div>
            </div>
          )}
        </div>
      </div>
      <SourceDrawer req={source} passage={passage} onClose={() => setSource(null)} />
    </SourceContext.Provider>
  );
}
