// "Scanner setup": the chosen UW protocol laid out the way a CT console organises it (task list +
// settings collections), with a guided checklist. Every value links to its manual page.
import { BookOpen, Check, ChevronDown, Loader2, MonitorCog } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ProposalStatus } from "./Recommendation";
import { api, type ApprovalRecord, type ContrastDecision, type Leaf, type LeafMap, type Passage, type ProtocolRef, type ScanProgram } from "../api";
import { fmtDate } from "../format";
import { ExamName } from "../exam";
import { Button, Flag, Sheet, Skeleton, cx, useOpenSource } from "../ui";

/** "None", "N/A" and the like are real answers on the console but noise in a sentence. */
const said = (v: string | undefined) => (v && !/^(none|no|n\/?a|not applicable|-+)\.?$/i.test(v.trim()) ? v : undefined);

const UW_DOC = "UW/GE CT Protocols, Revolution Apex Elite, Version 11 (2025)";
const UW_URL = "https://uwmadison.box.com/s/6lptomuvfrtfe6a260xfn5uku56bhcl9";

const leaf = (m: LeafMap | undefined, k: string): Leaf | undefined => {
  const v = m?.[k];
  return v && typeof v === "object" && v.value ? v : undefined;
};

/* ---------------------------------------------------------------- console fields */

type Register = (p: Passage) => void;

/** Opens the manual page a value came from, with the value highlighted. */
function useShowPage(proto: ProtocolRef | null, register: Register) {
  const open = useOpenSource();
  return (l: Leaf, title?: string) => {
    if (!proto) return;
    const pid = `uw:${proto.id}:p${l.page}`;
    register({ id: pid, doc: UW_DOC, section: proto.name, page: l.page, url: UW_URL, text: "" });
    open({ passageId: pid, quote: l.value.length >= 4 ? l.value : null, status: l.verified ? "supported" : "unsupported", title });
  };
}

/** A console value. It is a link to the manual page it was read from. */
function Value({ l, title, onShow }: { l: Leaf; title: string; onShow: (l: Leaf, title?: string) => void }) {
  return (
    <button onClick={() => onShow(l, title)} title={l.verified ? `Read from UW manual p.${l.page}. Open the page.` : `Not found word for word on p.${l.page}. Open the page to check.`}
      className="group inline-flex max-w-full cursor-pointer items-baseline gap-1.5 text-left">
      <span className="min-w-0 font-semibold underline decoration-rule-strong decoration-dotted underline-offset-[3px] group-hover:decoration-guest group-hover:decoration-solid">{l.value}</span>
      {l.verified ? <span className="shrink-0 text-meta font-semibold text-guest">p.{l.page}</span> : <Flag tone="warn">Check p.{l.page}</Flag>}
    </button>
  );
}

/** One console collection. Fields the manual states are listed; the ones it leaves out are named in one quiet line. */
function Collection({ title, map, fields, onShow, note }: { title: string; map: LeafMap | undefined; fields: [string, string][]; onShow: (l: Leaf, title?: string) => void; note?: string }) {
  const stated = fields.filter(([k]) => leaf(map, k));
  const missing = fields.filter(([k]) => !leaf(map, k)).map(([, label]) => label);
  return (
    <div className="px-4 pb-3 pt-4">
      <h4 className="caps border-b-2 border-ink pb-1 text-meta">{title}</h4>
      {stated.length > 0 && (
        <dl>
          {stated.map(([k, label]) => (
            <div key={k} className="grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] items-baseline gap-x-3 border-b border-rule py-1.5">
              <dt className="text-ink-2">{label}</dt>
              <dd className="min-w-0"><Value l={leaf(map, k)!} title={label} onShow={onShow} /></dd>
            </div>
          ))}
        </dl>
      )}
      {note && <p className="pt-1.5 text-meta text-ink-2">{note}</p>}
      {missing.length > 0 && (
        <p className="pt-1.5 text-meta text-mute">
          {stated.length ? "Not stated on these pages: " : "Not stated on these pages; confirm local policy: "}{missing.join(", ").toLowerCase()}.
        </p>
      )}
    </div>
  );
}

/** Recons and reformats: one block per row, because a seven-column table does not fit a docked panel. */
function Cards({ rows, cols, onShow }: { rows: LeafMap[]; cols: [string, string][]; onShow: (l: Leaf, title?: string) => void }) {
  if (!rows.length) return <p className="px-4 py-4 text-mute">None listed for this protocol.</p>;
  return (
    <ul className="divide-y divide-rule">
      {rows.map((r, i) => {
        const name = typeof r.name === "string" ? r.name : (r.name as Leaf)?.value;
        const cells = cols.map(([k, h]) => [h, leaf(r, k)] as const).filter(([, l]) => l);
        return (
          <li key={i} className="px-4 py-3">
            <div className="font-bold">{name}</div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-2 @lg:grid-cols-3">
              {cells.map(([h, l]) => (
                <div key={h} className="min-w-0">
                  <dt className="text-meta text-mute">{h}</dt>
                  <dd><Value l={l!} title={`${name} · ${h}`} onShow={onShow} /></dd>
                </div>
              ))}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------------------------------------------------------- protocol pages viewer */

function PagesSheet({ open, onClose, proto, pages }: { open: boolean; onClose: () => void; proto: ProtocolRef; pages: number[] }) {
  return (
    <Sheet open={open} onClose={onClose} side="right" title={`UW manual pp. ${pages[0]}–${pages.at(-1)}`}>
      <p className="mb-4 text-ink-2">{proto.name} · GE #{proto.ge_numbers}. These are the manual's own pages, unedited.</p>
      <div className="space-y-5">
        {pages.map((pg) => (
          <figure key={pg}>
            <figcaption className="mb-1.5 text-meta font-semibold text-mute">Page {pg}</figcaption>
            <img src={`/api/evidence/page.jpg?pid=${encodeURIComponent(`uw:${proto.id}:p${pg}`)}&full=1`} alt={`UW protocol manual page ${pg}`} loading="lazy"
              className="w-full rounded-[2px] bg-white shadow-lift ring-1 ring-rule" />
          </figure>
        ))}
      </div>
      <a href={UW_URL} target="_blank" rel="noreferrer" className="mt-5 inline-block text-meta font-semibold text-guest underline decoration-guest/30 underline-offset-[3px] hover:decoration-guest">Open the full manual (Box)</a>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- console */

type Task = { key: string; label: string; sub?: string };

/** "Series 3, Group 1 - Post Con" -> "S3 · Post Con", the way the step list names it. */
function groupLabel(raw: string): string {
  const m = raw.match(/^Series (\d+),?\s*(?:Group \d+)?\s*[-–:]?\s*(.*)$/i);
  return m ? `S${m[1]} · ${m[2] || "Scan"}` : raw;
}

/** `noContrast`: the proposal is a non-contrast CT, so the manual's post-contrast series and injector program are left out. */
/** What the technologist must know before touching the console: whether a radiologist has approved this setup,
 *  and any contrast finding on the record. A draft is a draft at the scanner too. */
function SetupStatus({ approval, contrast, onProposal }: { approval: ApprovalRecord | null; contrast: ContrastDecision | null; onProposal?: () => void }) {
  const flagged = contrast && contrast.agent !== "none" ? contrast.hits.filter((h) => h.severity !== "info") : [];
  const tone = contrast?.decision === "high_risk" ? "risk" : "warn";
  const at = approval ? new Date(approval.at) : null;
  const when = approval && at && !Number.isNaN(at.getTime()) ? `${fmtDate(approval.at.slice(0, 10))}, ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : approval?.at;
  return (
    <div className="border-b border-rule px-4 py-2 sm:px-5" role="status">
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {approval
          ? <><Flag tone="ok"><Check className="size-3" strokeWidth={3} aria-hidden />Approved</Flag><span className="font-semibold">Approved by {approval.approver || "the radiologist"}</span><span className="text-mute">{when}</span></>
          : <><Flag tone="warn">Draft</Flag><span className="font-semibold">Not yet approved by a radiologist.</span><span className="text-ink-2">Do not scan from this setup until it is.</span>
            {onProposal && <button type="button" onClick={onProposal} className="cursor-pointer font-semibold text-guest underline decoration-guest/30 underline-offset-[3px] hover:decoration-guest">Review and approve the proposal</button>}</>}
      </p>
      {flagged.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {flagged.map((h) => (
            <li key={h.rule_id} className="flex items-start gap-2.5"><Flag tone={h.severity === "stop" ? tone : "warn"} className="mt-0.5">Contrast</Flag><span className="min-w-0">{h.message}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ScannerConsole({ protocol, noContrast = false, register, contrast = null, approval = null, onProposal, proposal = "idle" }: {
  protocol: ProtocolRef | null; noContrast?: boolean; register: (p: Passage) => void; contrast?: ContrastDecision | null; approval?: ApprovalRecord | null;
  onProposal?: () => void;
  /** Where the proposal stands: with no protocol yet, "still being made" and "none was chosen" are different things. */
  proposal?: ProposalStatus;
}) {
  const [prog, setProg] = useState<ScanProgram | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [task, setTask] = useState("patient");
  const [done, setDone] = useState<Set<string>>(new Set());
  const [pagesOpen, setPagesOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const show = useShowPage(protocol, register);
  const [started, setStarted] = useState(Date.now());
  const [, tick] = useState(0);

  useEffect(() => {
    if (!protocol) return;
    let live = true;
    setProg(null);
    setErr(null);
    setTask("patient");
    setDone(new Set());
    setStarted(Date.now());
    api.program(protocol.id, noContrast).then((p) => live && setProg(p)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [protocol?.id, noContrast]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (prog || err || !protocol) return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [prog, err, protocol]);

  const groups = useMemo(() => (prog?.series ?? []).flatMap((s) => s.groups.map((g, i) => ({ series: s.name, g, i }))), [prog]);

  const tasks: Task[] = useMemo(() => {
    if (!prog) return [];
    return [
      { key: "patient", label: "Patient & prep" },
      { key: "scout", label: "Scout" },
      ...groups.map(({ g }, i) => {
        return { key: `g${i}`, label: groupLabel(String((typeof g.name === "string" ? g.name : "") || `Group ${i + 1}`)) };
      }),
      // a non-contrast exam has no injector step at all
      ...(prog.omitted ? [] : [{ key: "contrast", label: "Contrast & injector" }]),
      { key: "recons", label: `Recons (${prog.recons.length})` },
      { key: "reformats", label: `Reformats (${prog.reformats.length})` },
    ];
  }, [prog, groups]);

  const steps = useMemo(() => {
    if (!prog || !protocol) return {} as Record<string, string>;
    // each step says what to do; the values themselves are in the table under it, each with its page
    const v = (m: LeafMap, k: string) => said(leaf(m, k)?.value);
    const out: Record<string, string> = {};
    out.patient = `Select “${protocol.name}” (GE #${protocol.ge_numbers.split("/")[0]}) in the UW protocol tree, then position and prep the patient.`;
    out.scout = "Acquire the scout with these settings.";
    groups.forEach((_, i) => { out[`g${i}`] = "Prescribe the range, then check timing, kV and mA, and coverage speed."; });
    out.contrast = v(prog.contrast, "agent") || v(prog.contrast, "injector_program") ? "Load the injector with this program." : "No IV contrast in this protocol.";
    out.recons = prog.recons.length ? `Check the ${prog.recons.length} recons against this table.` : "No recons listed.";
    out.reformats = `${prog.reformats.length ? "Confirm the reformats, then" : "Then"} press Confirm Settings.`;
    return out;
  }, [prog, protocol, groups]);

  if (!protocol) {
    // no setup to show: say whether the proposal is still being made, chose nothing, or failed, and offer the way back
    const open = onProposal && <button type="button" onClick={onProposal} className="mt-3 inline-flex cursor-pointer items-center font-semibold text-guest underline decoration-guest/30 underline-offset-[3px] hover:decoration-guest">Open the proposal</button>;
    const state = {
      running: { title: "Preparing: the proposal is still being made", body: "The exam and protocol are being chosen now, usually within about ten seconds. The scanner setup appears here as soon as a protocol is picked." },
      idle: { title: "Preparing: the proposal is still being made", body: "The scanner setup appears here as soon as a protocol is picked." },
      unclear: { title: "No protocol: the order needs clarifying first", body: "The order names no body region or protocol, so nothing was proposed and there is no setup to show." },
      failed: { title: "No setup: the proposal could not be made", body: "The proposal did not finish, so no protocol was chosen. Open it to see the error and try again." },
      ready: { title: "No protocol was chosen for this order", body: "The proposal finished without matching a UW protocol, so there is no setup to show." },
    }[proposal];
    const busy = proposal === "running" || proposal === "idle";
    return (
      <div className="mx-auto max-w-[46ch] px-6 py-12 text-center" role="status">
        <div className="mb-3 flex justify-center text-mute">{busy ? <Loader2 className="size-6 animate-spin text-guest" aria-hidden /> : <MonitorCog className="size-6" aria-hidden />}</div>
        <div className="text-ui font-bold">{state.title}</div>
        <p className="mt-1 text-ui text-mute">{state.body}</p>
        {open}
      </div>
    );
  }
  if (err) return <div className="p-5 font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>{err}</div>;
  if (!prog) {
    const s = Math.round((Date.now() - started) / 1000);
    return (
      <div className="space-y-3 p-5">
        <p className="flex items-center gap-2 font-semibold" role="status">
          <Loader2 className="size-4 animate-spin text-guest" aria-hidden />
          Reading UW manual pp. {protocol.first_page}–{protocol.last_page} into a scanner program · {s} s
        </p>
        <p className="text-meta text-mute">The first time a protocol is opened this takes about 30 seconds; after that it is instant.</p>
        <div className="grid grid-cols-[150px_1fr] gap-3"><div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-8" />)}</div><Skeleton className="h-64" /></div>
      </div>
    );
  }

  const g = task.startsWith("g") ? groups[Number(task.slice(1))]?.g : undefined;
  const untimed = !!g && typeof g.name === "string" && !!prog.omitted?.untimed.includes(g.name);
  const left = prog.omitted ? [...prog.omitted.groups.map(groupLabel), ...(prog.omitted.injector ? ["the injector program"] : [])] : [];
  const doneCount = tasks.filter((t) => done.has(t.key)).length;
  const taskIndex = Math.max(0, tasks.findIndex((t) => t.key === task));

  return (
    <div className="@container">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="font-bold"><ExamName text={protocol.name} /></div>
          <div className="text-meta text-mute">Laid out like the console of a 160 mm Revolution Apex-class scanner · UW manual pp. {protocol.first_page}–{protocol.last_page}</div>
        </div>
        <Button size="sm" onClick={() => setPagesOpen(true)} icon={<BookOpen className="size-3.5" />}>Protocol pages</Button>
      </div>

      <SetupStatus approval={approval} contrast={contrast} onProposal={onProposal} />

      {left.length > 0 && (
        <p className="border-b border-rule px-4 py-2 text-ink-2 sm:px-5" role="note">
          <b className="font-semibold text-ink">No IV contrast for this CT.</b> This protocol also covers the with-contrast exam: {left.join(" and ")} {left.length > 1 ? "are" : "is"} left out.
        </p>
      )}

      <div className="flex items-center gap-3 border-b border-rule px-4 py-2 sm:px-5">
        <span className="whitespace-nowrap text-meta font-semibold">Guided setup · {doneCount} of {tasks.length} steps done</span>
        <span className="flex flex-1 gap-0.5" aria-hidden>{tasks.map((t) => <span key={t.key} className={cx("h-1.5 flex-1 transition-colors duration-300", done.has(t.key) ? "bg-ink" : "bg-rule")} />)}</span>
      </div>

      <div className="grid grid-cols-1 @2xl:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Setup steps" className="scroll-thin flex gap-1 overflow-x-auto border-b border-rule bg-panel p-2 @2xl:block @2xl:space-y-0.5 @2xl:overflow-visible @2xl:border-b-0 @2xl:border-r">
          {tasks.map((t, i) => (
            <button key={t.key} onClick={() => setTask(t.key)} aria-current={task === t.key ? "step" : undefined}
              className={cx("flex shrink-0 cursor-pointer items-start gap-2 rounded-ctl px-2.5 py-1.5 text-left transition-colors @2xl:w-full",
                task === t.key ? "bg-ink font-semibold text-white" : "text-ink-2 hover:bg-hover hover:text-ink")}>
              {done.has(t.key) ? <Check className={cx("mt-0.5 size-4 shrink-0", task === t.key ? "text-white" : "text-ok")} strokeWidth={3} aria-label="done" /> : <span className={cx("w-4 shrink-0 text-center", task === t.key ? "text-white/80" : "text-mute")}>{i + 1}</span>}
              <span className="whitespace-nowrap leading-snug @2xl:whitespace-normal">{t.label}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0">
          <div className="border-b border-rule bg-guest-soft px-4 py-3">
            <h3 className="font-bold">Step {taskIndex + 1}: {tasks[taskIndex]?.label}</h3>
            <p className="mt-0.5 max-w-[75ch] text-ink-2">{steps[task]}</p>
          </div>
          {task === "patient" && (<>
            <Collection title="Patient position" map={prog.patient} onShow={show} fields={[["position", "Position"], ["orientation", "Orientation"], ["landmark", "Landmark"], ["arms", "Arms"]]} />
            <Collection title="Prep" map={prog.prep} onShow={show} fields={[["oral_contrast", "Oral contrast"], ["pre_scan_instructions", "Pre-scan"]]} />
          </>)}
          {task === "scout" && (
            <Collection title="Scout" map={prog.scout} onShow={show} fields={[["views", "Views"], ["range", "Range"], ["kv", "kV"], ["ma", "mA"]]} />
          )}
          {g && (<>
            <Collection title="Anatomy selection" map={g} onShow={show} fields={[["start_location", "Start"], ["end_location", "End"], ["sfov", "SFOV"]]} />
            <Collection title="Timing" map={g} onShow={show} fields={untimed ? [["breath_hold", "Breath hold"]] : [["timing", "Delay / trigger"], ["breath_hold", "Breath hold"]]}
              note={untimed ? "No injection delay: this scan is done without IV contrast." : undefined} />
            <Collection title="kV and mA control" map={g} onShow={show} fields={[["kv", "kV"], ["ma_control", "mA control"], ["noise_index", "Noise index"]]} />
            <Collection title="Scan type and coverage speed" map={g} onShow={show} fields={[["scan_type", "Scan type"], ["detector_coverage", "Detector coverage"], ["pitch", "Pitch"], ["rotation_time", "Rotation time"]]} />
          </>)}
          {task === "contrast" && (
            <Collection title="Contrast" map={prog.contrast} onShow={show} fields={[["agent", "Agent"],
              // "Iopamidol 370 mg/ml" already states the concentration: do not list it as missing
              ...((/\d\s*mg/i.test(leaf(prog.contrast, "agent")?.value ?? "") && !leaf(prog.contrast, "concentration") ? [] : [["concentration", "Concentration"]]) as [string, string][]),
              ["volume", "Volume"], ["rate", "Rate"], ["injector_program", "Injector program"], ["saline_flush", "Saline flush"]]} />
          )}
          {task === "recons" && (
            <Cards rows={prog.recons} onShow={show}
              cols={[["dfov", "DFOV"], ["recon_type", "Kernel"], ["ww_wl", "WW/WL"], ["asir_v", "ASiR-V"], ["slice_thickness", "Thickness"], ["interval", "Interval"], ["matrix_or_option", "Option"]]} />
          )}
          {task === "reformats" && (
            <Cards rows={prog.reformats} onShow={show}
              cols={[["source", "Source"], ["method", "Method"], ["rendering", "Rendering"], ["ww_wl", "WW/WL"], ["slice_thickness", "Thickness"], ["interval", "Interval"], ["orientation", "Plane"]]} />
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule px-4 py-3">
            <span className="text-meta text-mute">Every value is a link to the manual page it was read from.</span>
            <Button size="sm" variant="primary" onClick={() => {
              setDone((d) => new Set(d).add(task));
              if (taskIndex < tasks.length - 1) setTask(tasks[taskIndex + 1].key);
            }} icon={<Check className="size-3.5" strokeWidth={3} />}>
              {taskIndex === tasks.length - 1 ? "Done: confirm settings" : "Done, next step"}
            </Button>
          </div>
        </div>
      </div>

      {prog.notes.length > 0 && (
        <div className="border-t border-rule">
          <button type="button" onClick={() => setNotesOpen((x) => !x)} aria-expanded={notesOpen}
            className="flex w-full cursor-pointer items-center gap-1.5 px-4 py-2.5 text-left font-semibold text-ink-2 transition-colors hover:bg-panel hover:text-ink sm:px-5">
            {prog.notes.length} {prog.notes.length === 1 ? "note" : "notes"} from reading these pages<ChevronDown className={cx("size-4 transition-transform duration-200", notesOpen && "rotate-180")} aria-hidden />
          </button>
          {notesOpen && <ul className="fade list-disc space-y-1 px-4 pb-3 pl-8 text-ink-2 sm:px-5 sm:pl-9">{prog.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </div>
      )}

      <PagesSheet open={pagesOpen} onClose={() => setPagesOpen(false)} proto={protocol} pages={prog.pages} />
    </div>
  );
}
