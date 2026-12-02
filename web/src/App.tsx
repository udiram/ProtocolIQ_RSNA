// Demo EHR shell ("Cedar EHR") with the ProtocolIQ plugin inside it.
//   #/queue                      protocoling worklist
//   #/queue/:oid                 worklist with one order open in ProtocolIQ
//   #/patients                   patient list
//   #/p/:pid/:tab                patient chart (summary | results | imaging | orders | ask)
//   #/p/:pid/orders/:oid         chart with ProtocolIQ docked on that order
//   #/order/:oid                 deep link (e.g. from an outside EHR's CDS card)
import { Lock } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type Brief, type CensusPatient, type Passage, type RecResult } from "./api";
import { About } from "./About";
import { Team } from "./Team";
import { WalkthroughDialog } from "./Walkthrough";
import { hasSeenWalkthrough, rememberWalkthrough } from "./walkthrough-state";
import { Chart, usePatientContrast, type ChartTab } from "./ehr/Chart";
import { Library } from "./ehr/Library";
import { Patients } from "./ehr/Patients";
import { Worklist } from "./ehr/Worklist";
import { egfrTone, sexShort } from "./format";
import { PIQLogo, PluginPanel } from "./plugin/Plugin";
import { PassagesContext, SourceDrawer } from "./Source";
import { Button, Flag, SourceContext, cx, inputCls, toneText, type SourceRequest } from "./ui";

type Route =
  | { view: "queue"; oid?: string; setup?: boolean }
  | { view: "patients" }
  | { view: "library" }
  | { view: "about" }
  | { view: "team" }
  | { view: "chart"; pid: string; tab: ChartTab; oid?: string; compose?: boolean };

function parse(): Route {
  const h = decodeURIComponent(location.hash.replace(/^#/, ""));
  // "#/p/<patient>/orders/new" opens the order form, "#/queue/<order>/setup" the scanner setup: the Overview's tour links
  let m = h.match(/^\/p\/([^/]+)\/orders\/new$/);
  if (m) return { view: "chart", pid: m[1], tab: "orders", compose: true };
  m = h.match(/^\/p\/([^/]+)\/orders\/(.+)$/);
  if (m) return { view: "chart", pid: m[1], tab: "orders", oid: m[2] };
  if (h === "/library") return { view: "library" };
  if (h === "/about") return { view: "about" };
  if (h === "/team" || h === "/about-us") return { view: "team" };
  if (h === "/patients") return { view: "patients" };
  m = h.match(/^\/p\/([^/]+)(?:\/(summary|results|imaging|orders|ask))?$/);
  if (m) return { view: "chart", pid: m[1], tab: (m[2] as ChartTab) ?? "summary" };
  m = h.match(/^\/(?:order|queue)\/([^/]+)(\/setup)?$/);
  if (m) return { view: "queue", oid: m[1], setup: !!m[2] };
  return { view: "queue" };
}

function href(r: Route): string {
  if (r.view === "queue") return r.oid ? `#/queue/${encodeURIComponent(r.oid)}` : "#/queue";
  if (r.view === "chart") return r.oid ? `#/p/${encodeURIComponent(r.pid)}/orders/${encodeURIComponent(r.oid)}` : `#/p/${encodeURIComponent(r.pid)}/${r.tab}`;
  return `#/${r.view}`;
}
const go = (r: Route) => { location.hash = href(r); };

function useRoute(): Route {
  const [r, setR] = useState<Route>(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return r;
}

function CedarMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
      <path d="M12 2.5 17 9h-2.6l3.9 5.2h-3.1L19 19H5l3.8-4.8H5.7L9.6 9H7z" fill="currentColor" />
      <rect x="11" y="18.5" width="2" height="3.5" fill="currentColor" />
    </svg>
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
    <div className="flex min-h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 bg-shell px-5 text-shell-ink"><CedarMark /><span className="text-ui font-extrabold">Cedar EHR</span><span className="text-meta text-shell-mute">Demo hospital · synthetic patients</span></div>
      <div className="grid flex-1 place-items-center px-4 py-10">
        <form onSubmit={submit} className="guest w-full max-w-[400px] rounded-box border border-rule bg-sheet p-7 shadow-lift">
          <div className="flex items-center gap-2.5"><PIQLogo size={28} /><span className="text-title font-extrabold tracking-[-0.02em] text-guest">ProtocolIQ</span></div>
          <p className="mt-3 text-ui text-ink-2">CT protocoling inside the EHR: the right exam, safe contrast and the scanner protocol, each one cited to its page.</p>
          <label className="mt-6 block">
            <span className="text-meta font-semibold text-mute">Team password</span>
            <span className="relative mt-1 block">
              <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mute" aria-hidden />
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" className={cx(inputCls, "h-11 pl-9")} />
            </span>
          </label>
          {err && <p className="mt-2 text-ui font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>{err}</p>}
          <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={!pw}>Sign in</Button>
          <p className="mt-4 text-center text-meta text-mute">No password? <a href="#/about" className="font-semibold text-guest underline underline-offset-[3px]">Read how ProtocolIQ works</a></p>
        </form>
      </div>
    </div>
  );
}

/** Find a patient from anywhere: type a name, pick with the arrow keys. */
function PatientSearch({ patients, onPick }: { patients: CensusPatient[] | null; onPick: (pid: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? (patients ?? []).filter((p) => (p.name ?? "").toLowerCase().includes(s)).slice(0, 8) : [];
  }, [patients, q]);
  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);
  const pick = (p: CensusPatient) => { setQ(""); setOpen(false); onPick(p.id); };
  return (
    <div ref={box} className="relative hidden w-[260px] md:block">
      <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(list.length - 1, i + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
          else if (e.key === "Enter" && list[at]) pick(list[at]);
          else if (e.key === "Escape") { setOpen(false); (e.target as HTMLInputElement).blur(); }
        }}
        role="combobox" aria-expanded={open && !!q} aria-controls="patient-results" aria-label="Find a patient" placeholder="Find a patient"
        className="h-8 w-full rounded-ctl border border-transparent bg-shell-2 px-3 text-ui text-shell-ink placeholder:text-shell-mute hover:border-shell-mute/50 focus:border-shell-ink focus:outline-none" />
      {open && q.trim() && (
        <ul id="patient-results" role="listbox" className="absolute right-0 top-10 z-50 w-[340px] overflow-hidden rounded-box border border-rule bg-sheet py-1 text-ink shadow-pop">
          {list.length === 0 && <li className="px-3 py-3 text-ui text-mute">No patient matches “{q.trim()}”.</li>}
          {list.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === at}>
              <button onMouseEnter={() => setAt(i)} onClick={() => pick(p)} className={cx("flex w-full cursor-pointer items-baseline gap-2 px-3 py-2 text-left", i === at && "bg-hover")}>
                <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                <span className="text-meta text-mute">{p.age != null ? `${p.age} ${sexShort(p.sex)}` : ""}</span>
                <span className={cx("w-16 text-right text-meta font-semibold", toneText(egfrTone(p.egfr)))}>{p.egfr ? `eGFR ${p.egfr.value.toFixed(0)}` : "no eGFR"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const [walkthrough, setWalkthrough] = useState<"welcome" | "replay" | null>(() => hasSeenWalkthrough() ? null : "welcome");
  const watch = useCallback(() => setWalkthrough("replay"), []);
  const close = useCallback(() => { rememberWalkthrough(); setWalkthrough(null); }, []);
  return <><AppShell onWatch={watch} />{walkthrough && <WalkthroughDialog welcome={walkthrough === "welcome"} onClose={close} />}</>;
}

function AppShell({ onWatch }: { onWatch: () => void }) {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const route = useRoute();
  const [census, setCensus] = useState<CensusPatient[] | null>(null);
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<SourceRequest | null>(null);
  const [passages, setPassages] = useState<Record<string, Passage>>({});
  const [fhir, setFhir] = useState<"live" | "snapshot" | "unknown">("unknown");
  const [opened, setOpened] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem("piq-opened") ?? "[]")); } catch { return new Set(); }
  });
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

  const setCache = useCallback((id: string, r: RecResult) => {
    cache.current.set(id, r);
    setPassages((s) => ({ ...s, ...r.passages }));
  }, []);
  const addPassages = useCallback((p: Record<string, Passage>) => setPassages((s) => ({ ...s, ...p })), []);
  const updateBrief = useCallback((b: Brief) => setBriefs((all) => all.map((x) => (x.order.order_id === b.order.order_id ? b : x))), []);

  const oid = route.view === "queue" || route.view === "chart" ? route.oid : undefined;
  // an order that has been opened stays marked as seen for the rest of the session
  useEffect(() => {
    if (!oid) return;
    setOpened((s) => {
      if (s.has(oid)) return s;
      const next = new Set(s).add(oid);
      try { sessionStorage.setItem("piq-opened", JSON.stringify([...next])); } catch { /* private window */ }
      return next;
    });
  }, [oid]);

  const pid = route.view === "chart" ? route.pid : null;
  const patientOrders = useMemo(() => briefs.filter((b) => b.order.patient_id === pid), [briefs, pid]);
  const chartBrief = route.view === "chart" && oid ? briefs.find((b) => b.order.order_id === oid) : undefined;
  const chartInfo = usePatientContrast(chartBrief ? chartBrief.order.patient_id : null);
  useEffect(() => { if (chartInfo) addPassages(chartInfo.passages); }, [chartInfo, addPassages]);
  const pending = briefs.filter((b) => b.status === "pending").length;

  if (auth === "checking") return <div className="grid h-full place-items-center"><PIQLogo size={32} /></div>;
  // Public information pages remain available on installations that enable the optional password.
  if (auth === "out" && (route.view === "about" || route.view === "team")) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 bg-shell px-5 text-shell-ink">
          <CedarMark /><span className="text-ui font-extrabold">Cedar EHR</span><span className="hidden text-meta text-shell-mute sm:inline">Demo hospital · synthetic patients</span>
          <a href="#/queue" className="ml-auto rounded-ctl border border-shell-mute px-3 py-1 text-meta font-semibold text-shell-ink hover:bg-white/10">Sign in to the demo</a>
        </div>
        <main className="scroll-thin min-h-0 flex-1 overflow-y-auto">{route.view === "team" ? <Team /> : <About onWatch={onWatch} />}</main>
      </div>
    );
  }
  if (auth === "out") return <Login onDone={() => { setLoading(true); load(); }} />;

  const nav: { view: "queue" | "patients" | "library" | "about" | "team"; label: string; short: string; count?: number }[] = [
    { view: "queue", label: "Worklist", short: "Worklist", count: pending },
    { view: "patients", label: "Patients", short: "Patients" },
    { view: "library", label: "Protocol library", short: "Library" },
    { view: "about", label: "Overview", short: "Overview" },
    { view: "team", label: "About Us", short: "About Us" },
  ];
  const openChart = (p: string) => go({ view: "chart", pid: p, tab: "summary" });

  return (
    <SourceContext.Provider value={setSource}>
      <PassagesContext.Provider value={passages}>
        <div className="flex h-full flex-col">
          <header className="z-30 flex h-12 shrink-0 items-stretch gap-3 bg-shell pl-4 pr-3 text-shell-ink sm:gap-6">
            <a href="#/queue" className="flex items-center gap-2" aria-label="Cedar EHR, worklist">
              <CedarMark />
              <span className="hidden whitespace-nowrap text-ui font-extrabold tracking-[-0.01em] sm:inline">Cedar EHR</span>
            </a>
            <nav className="scroll-thin flex min-w-0 items-stretch gap-3 overflow-x-auto sm:gap-5" aria-label="Main">
              {nav.map((n) => {
                const on = route.view === n.view || (n.view === "patients" && route.view === "chart");
                return (
                  <a key={n.view} href={`#/${n.view}`} aria-current={on ? "page" : undefined}
                    className={cx("flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-[3px] pt-[3px] text-ui transition-colors",
                      on ? "border-shell-ink font-bold text-shell-ink" : "border-transparent font-medium text-shell-mute hover:text-shell-ink")}>
                    <span className="hidden lg:inline">{n.label}</span><span className="lg:hidden">{n.short}</span>
                    {n.count ? <span className={cx("hidden font-medium sm:inline", on ? "text-shell-mute" : "")}>{n.count}</span> : null}
                  </a>
                );
              })}
            </nav>
            <div className="ml-auto hidden items-center gap-4 md:flex">
              <PatientSearch patients={census} onPick={openChart} />
              <span className="hidden items-center gap-2 whitespace-nowrap text-meta text-shell-mute xl:flex"
                title={fhir === "snapshot" ? "The SIIM server is not answering: patient data comes from the saved snapshot" : "Patient data is read live from the SIIM FHIR R5 server"}>
                {fhir === "snapshot" ? <Flag tone="warn">Snapshot</Flag> : <span className="size-2 rounded-full bg-[#6fd6a0]" aria-hidden />}
                SIIM FHIR R5{fhir === "live" ? " · live" : ""}
              </span>
              <span className="hidden whitespace-nowrap text-meta font-medium text-shell-ink lg:inline">Dr. Demo · Radiology</span>
            </div>
          </header>

          <div className="flex min-h-0 flex-1">
            <main key={route.view} className={cx("scroll-thin min-w-0 flex-1", route.view === "library" || route.view === "queue" ? "overflow-hidden" : "overflow-y-auto")}>
              <div key={route.view} className={cx("page-in", route.view === "library" || route.view === "queue" ? "h-full" : "min-h-full")}>
              {route.view === "library" && <Library onPassages={addPassages} />}
              {route.view === "about" && <About onWatch={onWatch} />}
              {route.view === "team" && <Team />}
              {route.view === "patients" && <Patients patients={census} onPick={openChart} />}
              {route.view === "queue" && (
                <Worklist briefs={briefs} loading={loading} oid={route.oid} setup={route.setup} opened={opened}
                  onOpen={(o) => go({ view: "queue", oid: o ?? undefined })} onChart={openChart}
                  cache={cache.current} setCache={setCache} onBriefChange={updateBrief} onPassages={addPassages} />
              )}
              {route.view === "chart" && (
                <Chart pid={route.pid} tab={route.tab} compose={route.compose} orders={patientOrders} openOrder={oid}
                  onTab={(t) => go({ view: "chart", pid: route.pid, tab: t })}
                  onPassages={addPassages}
                  onOpenOrder={(o) => go({ view: "chart", pid: route.pid, tab: "orders", oid: o })}
                  onSigned={(b) => { setBriefs((all) => [b, ...all]); load(); go({ view: "chart", pid: route.pid, tab: "orders", oid: b.order.order_id }); }}
                  onCancelled={(o) => { setBriefs((all) => all.filter((x) => x.order.order_id !== o)); if (oid === o) go({ view: "chart", pid: route.pid, tab: "orders" }); load(); }} />
              )}
              </div>
            </main>

            {chartBrief && (
              <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[min(560px,46vw)] lg:shrink-0">
                <div className="fade absolute inset-0 bg-ink/45 lg:hidden" onClick={() => go({ view: "chart", pid: chartBrief.order.patient_id, tab: "orders" })} />
                <div className="slide-in absolute inset-y-0 right-0 w-full max-w-[560px] lg:static lg:h-full lg:max-w-none">
                  <PluginPanel key={chartBrief.order.order_id} brief={chartBrief} docked
                    preContrast={chartInfo?.contrast ?? null} cache={cache.current} setCache={setCache}
                    onBriefChange={updateBrief} onPassages={addPassages}
                    onClose={() => go({ view: "chart", pid: chartBrief.order.patient_id, tab: "orders" })} />
                </div>
              </div>
            )}
          </div>
        </div>
        <SourceDrawer req={source} passage={source?.passageId ? passages[source.passageId] : undefined} onClose={() => setSource(null)} />
      </PassagesContext.Provider>
    </SourceContext.Provider>
  );
}
