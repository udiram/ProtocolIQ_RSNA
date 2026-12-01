// "Scanner setup": the chosen UW protocol laid out the way a CT console organises it (task list +
// settings collections), with a guided checklist. Every value links to its manual page.
import { BookOpen, Check, FileStack, Loader2, MonitorCog, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type Leaf, type LeafMap, type Passage, type ProtocolRef, type ScanProgram } from "../api";
import { Button, Label, Sheet, Skeleton, cx, useOpenSource } from "../ui";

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

function Field({ label, l, onShow }: { label: string; l: Leaf; onShow: (l: Leaf, title?: string) => void }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="shrink-0 text-[12.5px] text-muted">{label}</span>
      <button onClick={() => onShow(l, label)} className="group flex min-w-0 cursor-pointer items-baseline gap-2 text-right" title={l.verified ? `From UW manual p.${l.page}` : `Not found on p.${l.page}: check the page`}>
        <span className="num min-w-0 border-b border-dashed border-line-strong text-[13px] text-fg group-hover:border-accent group-hover:text-accent">{l.value}</span>
        <span className={cx("num shrink-0 rounded px-1 text-[10.5px]", l.verified ? "bg-accent/10 text-accent" : "bg-warn/15 text-warn")}>
          {l.verified ? "" : "check "}p.{l.page}
        </span>
      </button>
    </div>
  );
}

/** One console collection. Fields the manual states are listed; the ones it leaves out are named in one quiet line. */
function Collection({ title, map, fields, onShow }: { title: string; map: LeafMap | undefined; fields: [string, string][]; onShow: (l: Leaf, title?: string) => void }) {
  const stated = fields.filter(([k]) => leaf(map, k));
  const missing = fields.filter(([k]) => !leaf(map, k)).map(([, label]) => label);
  return (
    <div className="border-b border-line px-4 py-3 last:border-b-0">
      <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-fg-2">
        <span className="size-1.5 rounded-full bg-accent/70" aria-hidden />
        {title}
      </div>
      {stated.length > 0 && <div className="divide-y divide-line/50">{stated.map(([k, label]) => <Field key={k} label={label} l={leaf(map, k)!} onShow={onShow} />)}</div>}
      {missing.length > 0 && (
        <p className="py-1 text-[12px] text-subtle">
          {stated.length ? "Not stated on these pages: " : "The manual leaves this to the site default: "}{missing.join(", ").toLowerCase()}.
        </p>
      )}
    </div>
  );
}

/** Recons and reformats: one card per row, because a seven-column table does not fit a docked panel. */
function Cards({ rows, cols, onShow }: { rows: LeafMap[]; cols: [string, string][]; onShow: (l: Leaf, title?: string) => void }) {
  if (!rows.length) return <p className="px-4 py-3 text-[13px] text-subtle">None listed for this protocol.</p>;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r, i) => {
        const name = typeof r.name === "string" ? r.name : (r.name as Leaf)?.value;
        const cells = cols.map(([k, h]) => [h, leaf(r, k)] as const).filter(([, l]) => l);
        return (
          <li key={i} className="px-4 py-3">
            <div className="text-[13px] font-medium text-fg">{name}</div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
              {cells.map(([h, l]) => (
                <div key={h} className="min-w-0">
                  <dt className="text-[11px] text-subtle">{h}</dt>
                  <dd>
                    <button onClick={() => onShow(l!, `${name} · ${h}`)} title={l!.verified ? `From UW manual p.${l!.page}` : `Not found on p.${l!.page}: check the page`}
                      className={cx("num max-w-full cursor-pointer border-b border-dashed text-left text-[12.5px] hover:border-accent hover:text-accent", l!.verified ? "border-line-strong text-fg" : "border-warn/60 text-warn")}>
                      {l!.value}
                    </button>
                  </dd>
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
    <Sheet open={open} onClose={onClose} side="right" title={<span className="flex items-center gap-2"><FileStack className="size-4 text-accent" />UW manual pp. {pages[0]}–{pages.at(-1)}</span>}>
      <p className="mb-4 text-[13px] text-muted">{proto.name} · GE #{proto.ge_numbers}. These are the manual's own pages, unedited.</p>
      <div className="space-y-4">
        {pages.map((pg) => (
          <figure key={pg}>
            <figcaption className="mb-1.5 text-[12px] text-subtle">Page {pg}</figcaption>
            <img
              src={`/api/evidence/page.jpg?pid=${encodeURIComponent(`uw:${proto.id}:p${pg}`)}&full=1`}
              alt={`UW protocol manual page ${pg}`}
              loading="lazy"
              className="w-full rounded-lg bg-white ring-1 ring-white/10"
            />
          </figure>
        ))}
      </div>
      <a href={UW_URL} target="_blank" rel="noreferrer" className="mt-5 inline-block text-[13px] text-accent hover:underline">Open the full manual (Box)</a>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- console */

type Task = { key: string; label: string; sub?: string };

export function ScannerConsole({ protocol, register }: { protocol: ProtocolRef | null; register: (p: Passage) => void }) {
  const [prog, setProg] = useState<ScanProgram | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [task, setTask] = useState("patient");
  const [done, setDone] = useState<Set<string>>(new Set());
  const [pagesOpen, setPagesOpen] = useState(false);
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
    api.program(protocol.id).then((p) => live && setProg(p)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [protocol?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
        const raw = String((typeof g.name === "string" ? g.name : "") || `Group ${i + 1}`);
        const m = raw.match(/^Series (\d+),?\s*(?:Group \d+)?\s*[-–:]?\s*(.*)$/i);
        return { key: `g${i}`, label: m ? `S${m[1]} · ${m[2] || "Scan"}` : raw };
      }),
      { key: "contrast", label: "Contrast & injector" },
      { key: "recons", label: `Recons (${prog.recons.length})` },
      { key: "reformats", label: `Reformats (${prog.reformats.length})` },
    ];
  }, [prog, groups]);

  const steps = useMemo(() => {
    if (!prog || !protocol) return {} as Record<string, string>;
    const v = (m: LeafMap, k: string) => said(leaf(m, k)?.value);
    const join = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(" · ");
    const out: Record<string, string> = {};
    const pos = join(v(prog.patient, "position"), v(prog.patient, "orientation"), v(prog.patient, "arms"), v(prog.patient, "landmark") && `landmark ${v(prog.patient, "landmark")}`);
    const prep = join(v(prog.prep, "oral_contrast"), v(prog.prep, "pre_scan_instructions"));
    out.patient = [`Select “${protocol.name}” (GE #${protocol.ge_numbers.split("/")[0]}) in the UW protocol tree.`, pos ? `Position: ${pos}.` : "Position the patient as usual for this region.", prep ? `Prep: ${prep}.` : "No oral contrast or special prep."].join(" ");
    out.scout = `Acquire the scout: ${join(v(prog.scout, "views"), v(prog.scout, "kv") && `${v(prog.scout, "kv")} kV`, v(prog.scout, "ma") && `${v(prog.scout, "ma")} mA`, v(prog.scout, "range")) || "as set in the protocol"}.`;
    groups.forEach(({ g }, i) => {
      out[`g${i}`] = `Prescribe ${join(v(g, "start_location") && `from ${v(g, "start_location")}`, v(g, "end_location") && `to ${v(g, "end_location")}`) || "the range"}; check timing${v(g, "timing") ? ` (${v(g, "timing")})` : ""}, kV/mA and coverage speed.`;
    });
    out.contrast = v(prog.contrast, "agent") || v(prog.contrast, "injector_program")
      ? `Load the injector: ${join(v(prog.contrast, "injector_program"), v(prog.contrast, "agent"), v(prog.contrast, "concentration"), v(prog.contrast, "volume"), v(prog.contrast, "rate"))}.`
      : "No IV contrast in this protocol.";
    out.recons = prog.recons.length ? `Check the ${prog.recons.length} recons against this table (DFOV, kernel, ASiR-V, thickness, interval).` : "No recons listed.";
    out.reformats = `${prog.reformats.length ? `Confirm the reformats (${prog.reformats.map((r) => (typeof r.name === "string" ? r.name : "")).filter(Boolean).join(", ")}), then` : "Then"} press Confirm Settings.`;
    return out;
  }, [prog, protocol, groups]);

  if (!protocol) {
    return <div className="grid place-items-center px-6 py-16 text-center text-[13.5px] text-muted">The scanner setup appears once a UW protocol is chosen.</div>;
  }
  if (err) return <div className="p-5 text-[13.5px] text-risk">{err}</div>;
  if (!prog) {
    const s = Math.round((Date.now() - started) / 1000);
    return (
      <div className="space-y-3 p-5">
        <p className="flex items-center gap-2 text-[13px] text-fg-2">
          <Loader2 className="size-4 animate-spin text-accent" aria-hidden />
          Reading UW manual pp. {protocol.first_page}–{protocol.last_page} into a scanner program… <span className="num text-subtle">{s}s</span>
        </p>
        <p className="text-[12px] text-subtle">The first time a protocol is opened this takes about 30 seconds; after that it's instant.</p>
        <div className="grid grid-cols-[150px_1fr] gap-3"><div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-8" />)}</div><Skeleton className="h-64" /></div>
      </div>
    );
  }

  const g = task.startsWith("g") ? groups[Number(task.slice(1))]?.g : undefined;
  const doneCount = tasks.filter((t) => done.has(t.key)).length;
  const taskIndex = Math.max(0, tasks.findIndex((t) => t.key === task));

  return (
    <div>
      {/* header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        <MonitorCog className="size-4 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium">{protocol.name}</div>
          <div className="text-[11.5px] text-subtle">Console layout for a 160 mm Revolution Apex-class scanner · UW manual pp. {protocol.first_page}–{protocol.last_page}</div>
        </div>
        <Button size="sm" variant="outline" onClick={() => setPagesOpen(true)} icon={<BookOpen className="size-3.5" />}>Protocol pages</Button>
      </div>

      {/* setup progress */}
      <div className="border-b border-line px-4 py-2.5 sm:px-5">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="font-medium uppercase tracking-[0.08em] text-subtle">Guided setup</span>
          <span className="num text-subtle">{doneCount}/{tasks.length} steps</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/5"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${(doneCount / Math.max(1, tasks.length)) * 100}%` }} /></div>
      </div>

      {/* console: steps + settings */}
      <div className="grid grid-cols-1 sm:grid-cols-[188px_1fr]">
        <nav aria-label="Setup steps" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line p-2 sm:block sm:space-y-0.5 sm:overflow-visible sm:border-b-0 sm:border-r">
          {tasks.map((t, i) => (
            <button
              key={t.key}
              onClick={() => setTask(t.key)}
              aria-current={task === t.key ? "step" : undefined}
              className={cx("flex shrink-0 cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors sm:w-full",
                task === t.key ? "bg-accent/12 text-fg ring-1 ring-accent/30" : "text-muted hover:bg-white/[0.04] hover:text-fg")}
            >
              {done.has(t.key) ? <Check className="mt-0.5 size-3.5 shrink-0 text-accent" strokeWidth={3} /> : <span className="num mt-px w-3.5 shrink-0 text-center text-[11px] text-subtle">{i + 1}</span>}
              <span className={cx("whitespace-nowrap leading-snug sm:whitespace-normal", done.has(t.key) && "text-subtle")}>{t.label}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0">
          <div className="border-b border-line bg-accent/[0.04] px-4 py-3">
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-accent">Step {taskIndex + 1} · {tasks[taskIndex]?.label}</div>
            <p className="mt-1 text-[13px] leading-relaxed text-fg-2">{steps[task]}</p>
          </div>
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Console settings</span>
            <span className="text-[11px] text-subtle">Dashed = console field · click to see the page</span>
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
            <Collection title="Timing" map={g} onShow={show} fields={[["timing", "Delay / trigger"], ["breath_hold", "Breath hold"]]} />
            <Collection title="kV and mA control" map={g} onShow={show} fields={[["kv", "kV"], ["ma_control", "mA control"], ["noise_index", "Noise index"]]} />
            <Collection title="Scan type & coverage speed" map={g} onShow={show} fields={[["scan_type", "Scan type"], ["detector_coverage", "Detector coverage"], ["pitch", "Pitch"], ["rotation_time", "Rotation time"]]} />
          </>)}
          {task === "contrast" && (
            <Collection title="Contrast" map={prog.contrast} onShow={show} fields={[["agent", "Agent"], ["concentration", "Concentration"], ["volume", "Volume"], ["rate", "Rate"], ["injector_program", "Injector program"], ["saline_flush", "Saline flush"]]} />
          )}
          {task === "recons" && (
            <Cards rows={prog.recons} onShow={show}
              cols={[["dfov", "DFOV"], ["recon_type", "Kernel"], ["ww_wl", "WW/WL"], ["asir_v", "ASiR-V"], ["slice_thickness", "Thickness"], ["interval", "Interval"], ["matrix_or_option", "Option"]]} />
          )}
          {task === "reformats" && (
            <Cards rows={prog.reformats} onShow={show}
              cols={[["source", "Source"], ["method", "Method"], ["rendering", "Rendering"], ["ww_wl", "WW/WL"], ["slice_thickness", "Thickness"], ["interval", "Interval"], ["orientation", "Plane"]]} />
          )}
          <div className="flex justify-end border-t border-line px-4 py-3">
            <Button size="sm" variant={taskIndex === tasks.length - 1 ? "primary" : "outline"} onClick={() => {
              setDone((d) => new Set(d).add(task));
              if (taskIndex < tasks.length - 1) setTask(tasks[taskIndex + 1].key);
            }} icon={<Check className="size-3.5" />}>
              {taskIndex === tasks.length - 1 ? "Done: Confirm Settings" : "Done, next step"}
            </Button>
          </div>
        </div>
      </div>

      {prog.notes.length > 0 && (
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <Label className="flex items-center gap-1.5"><TriangleAlert className="size-3 text-warn" /> Reading notes</Label>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] text-muted">{prog.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}

      <PagesSheet open={pagesOpen} onClose={() => setPagesOpen(false)} proto={protocol} pages={prog.pages} />
    </div>
  );
}
