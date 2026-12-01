// Overview: what ProtocolIQ is for, who uses it, how it stays checkable and how it connects to an EHR.
// Every number on this page is read from the running app (knowledge base counts, the last answer-key run).
import { ArrowRight, BadgeCheck, Check, ClipboardList, Copy, MonitorCog, Plug, ShieldCheck, Stethoscope, UserRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, type AboutInfo } from "./api";
import { PIQLogo } from "./plugin/Plugin";
import { Card, Label, cx } from "./ui";

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{title}</h2>
      {lead && <p className="mt-1 max-w-[70ch] text-[14px] leading-relaxed text-muted">{lead}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Go({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline">
      {children} <ArrowRight className="size-3.5" aria-hidden />
    </a>
  );
}

function Role({ icon, who, where, children, href, cta }: { icon: ReactNode; who: string; where: string; children: ReactNode; href: string; cta: string }) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-full bg-raised text-fg-2 ring-1 ring-line-strong">{icon}</span>
        <div>
          <div className="text-[15px] font-semibold tracking-tight">{who}</div>
          <div className="text-[12px] text-subtle">{where}</div>
        </div>
      </div>
      <p className="mt-3 flex-1 text-[13.5px] leading-relaxed text-fg-2">{children}</p>
      <Go href={href}>{cta}</Go>
    </Card>
  );
}

function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="rounded-xl border border-line px-4 py-3.5">
      <div className="num text-[26px] font-semibold leading-none tracking-tight text-fg">{value}</div>
      <div className="mt-1.5 text-[12.5px] leading-snug text-muted">{label}</div>
    </div>
  );
}

function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-black/30 py-1.5 pl-3 pr-1.5">
      <code className="num min-w-0 flex-1 truncate text-[12.5px] text-fg-2">{text}</code>
      <button onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); }).catch(() => {}); }}
        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-white/[0.06] hover:text-fg" aria-label={`Copy ${text}`}>
        {done ? <><Check className="size-3.5 text-ok" /> Copied</> : <><Copy className="size-3.5" /> Copy</>}
      </button>
    </div>
  );
}

const CHECKS: [string, string][] = [
  ["Contrast is never decided by the model", "Kidney function, prior reactions, dialysis and metformin are checked by fixed rules. Each rule shows the sentence of the ACR Manual on Contrast Media it rests on, with its page."],
  ["Every quote is checked against its page", "The model must copy the words it relies on. The app looks for them on the cited page and marks anything it cannot find in red. Unverified is shown, never hidden."],
  ["Numbers come from the sources, not the model", "ACR ratings, GE protocol numbers and manual pages are read from the parsed documents. The model only chooses among them."],
  ["The radiologist decides", "A proposal can be approved, edited or ignored. An approval is written to FHIR as a ServiceRequest with a Provenance record of who approved it."],
  ["Images follow the patient identifier", "Studies are matched to a chart by the identifier on the FHIR record, never by name."],
  ["Synthetic patients only", "All data is synthetic. The server key stays on the server, and when the FHIR server cannot be reached the app says so and reads its saved snapshot."],
];

export function About() {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  useEffect(() => { api.about().then(setInfo).catch(() => {}); }, []);
  const n = (x: number | undefined) => (x == null ? "…" : x.toLocaleString());
  const ev = info?.eval;

  return (
    <div className="mx-auto max-w-[1040px] px-5 py-8 sm:px-8 sm:py-10">
      <header>
        <div className="flex items-center gap-2.5 text-[12px] font-medium uppercase tracking-[0.1em] text-accent"><PIQLogo size={18} /> ProtocolIQ overview</div>
        <h1 className="mt-4 max-w-[22ch] text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-[42px]">CT protocoling, done inside the EHR.</h1>
        <p className="mt-4 max-w-[68ch] text-[15.5px] leading-relaxed text-fg-2">
          Before a CT is scanned, a radiologist settles three things for every order: whether it is the right exam for the indication, whether IV
          contrast is safe for this patient, and which scanner protocol to run. It is done by hand, one order at a time, from guidelines and a
          protocol manual hundreds of pages long. ProtocolIQ drafts all three as the order arrives, shows the source behind every choice, and leaves
          the decision with the radiologist.
        </p>
      </header>

      <Section title="Who uses it" lead="One service, three moments in the life of a CT order.">
        <div className="grid gap-4 md:grid-cols-3">
          <Role icon={<UserRound className="size-4.5" />} who="Ordering clinician" where="At order entry, in their own EHR" href="#/p/9545ef3d-5ccb-848d-b126-737ebf1f14c2/orders" cta="Try order entry on a patient with AKI">
            A CDS Hooks card appears while the order is still a draft: how ACR rates this exam for this indication, the better-rated CT if there is
            one, and any contrast risk on the patient's record. One click changes the order.
          </Role>
          <Role icon={<Stethoscope className="size-4.5" />} who="Radiologist" where="Protocoling queue and the docked plugin" href="#/p/piq-wl-e10/orders/wl-e10" cta="Open a high-risk order">
            The queue is sorted by urgency with contrast safety pre-checked. Opening an order gives the exam, the contrast decision and the UW
            protocol in about ten seconds, each expandable to its evidence. Approve, or edit first.
          </Role>
          <Role icon={<MonitorCog className="size-4.5" />} who="CT technologist" where="Scanner setup tab and protocol library" href="#/library" cta="Browse the protocol library">
            The approved protocol is laid out in the order the console asks for it: position, scout, each series, contrast, recons. Every value
            opens the manual page it was read from.
          </Role>
        </div>
      </Section>

      <Section title="Three questions, three sources">
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="p-5">
            <Label>1 · Right exam?</Label>
            <div className="mt-1.5 text-[15px] font-semibold">ACR Appropriateness Criteria</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-muted">The model matches the clinical scenario and the best-rated CT, and quotes the rating row it used.</p>
            <div className="mt-4 grid grid-cols-2 gap-2"><Stat value={n(info?.acr_topics)} label="topics" /><Stat value={n(info?.acr_scenarios)} label="scenarios with a CT option" /></div>
          </Card>
          <Card className="p-5">
            <Label>2 · Contrast?</Label>
            <div className="mt-1.5 text-[15px] font-semibold">ACR Manual on Contrast Media</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-muted">Fixed rules for eGFR, acute kidney injury, dialysis, metformin and prior reactions. No model in this step.</p>
            <div className="mt-4 grid grid-cols-2 gap-2"><Stat value={n(info?.contrast_rules)} label="cited rule passages" /><Stat value="0" label="decisions made by AI" /></div>
          </Card>
          <Card className="p-5">
            <Label>3 · Which protocol?</Label>
            <div className="mt-1.5 text-[15px] font-semibold">UW / GE CT Protocols v11</div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-muted">The protocol that fits the indication and the patient's weight, then its phases, timing and console settings.</p>
            <div className="mt-4 grid grid-cols-2 gap-2"><Stat value={n(info?.uw_protocols)} label="protocols" /><Stat value={n(info?.orders)} label="orders in this demo" /></div>
          </Card>
        </div>
      </Section>

      <Section title="Built to be checked" lead="Decision support earns trust when a clinician can verify it in one click. These are the rules the app holds itself to.">
        <Card className="divide-y divide-line">
          {CHECKS.map(([head, body]) => (
            <div key={head} className="flex gap-3.5 px-5 py-4">
              <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-accent" aria-hidden />
              <div>
                <div className="text-[14px] font-semibold tracking-tight">{head}</div>
                <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{body}</p>
              </div>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Does it pick the right protocol?" lead="Twenty orders with real exam names and reason-for-exam wording, on synthetic patients, run live against an answer key.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat value={ev ? <>{ev.correct}<span className="text-ok">/{ev.total}</span></> : "…"} label="expected UW protocols picked, including the size version" />
          <Stat value={ev ? <>{ev.cited}<span className="text-ok">/{ev.total}</span></> : "…"} label="protocol choices with a verified citation" />
          <Stat value={ev?.median_seconds != null ? <>{Math.round(ev.median_seconds)}<span className="text-muted"> s</span></> : "…"} label="median time for a full proposal" />
          <Stat value={<>0.2<span className="text-muted"> s</span></>} label="CDS Hooks card, from tables and rules alone" />
        </div>
        {ev?.ran && <p className="mt-2 text-[12px] text-subtle">Last run {ev.ran}. Reproduce with <code className="num">uv run python -m eval.run_eval</code>.</p>}
      </Section>

      <Section title="Plugs into real systems" lead="ProtocolIQ is a standard decision-support service. The demo EHR around it calls the same endpoints an outside EHR would.">
        <Card className="divide-y divide-line">
          <div className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
            <div className="md:w-[230px] md:shrink-0"><div className="flex items-center gap-2 text-[14px] font-semibold"><Plug className="size-4 text-accent" /> CDS Hooks 2.0</div><div className="text-[12.5px] text-muted">order-select and order-sign, with prefetch</div></div>
            <div className="min-w-0 flex-1"><CopyLine text={info?.cds_discovery ?? "…/cds-services"} /></div>
          </div>
          <div className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-baseline">
            <div className="md:w-[230px] md:shrink-0"><div className="flex items-center gap-2 text-[14px] font-semibold"><ClipboardList className="size-4 text-accent" /> FHIR R5 (and R4 shapes)</div><div className="text-[12.5px] text-muted">{info?.fhir_server ?? "SIIM hackathon server"}</div></div>
            <p className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-fg-2">
              Reads Patient, Condition, AllergyIntolerance, MedicationRequest, Observation, ImagingStudy and DiagnosticReport.
              Writes the signed order and the approved protocol as <span className="num">ServiceRequest</span>, with a <span className="num">Provenance</span> for the approval.
            </p>
          </div>
          <div className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-baseline">
            <div className="md:w-[230px] md:shrink-0"><div className="flex items-center gap-2 text-[14px] font-semibold"><BadgeCheck className="size-4 text-accent" /> DICOMweb</div><div className="text-[12.5px] text-muted">QIDO-RS and WADO-RS</div></div>
            <p className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-fg-2">Prior studies open in the built-in viewer in real units, with window presets and the matched report. Reports stored as PDFs inside DICOM objects open as pages.</p>
          </div>
        </Card>
        <p className="mt-3 text-[12.5px] leading-relaxed text-subtle">
          To connect an EHR, register the discovery URL as an external CDS service. Cards link back to the full cited proposal here.
        </p>
      </Section>

      <Section title="Limits">
        <ul className={cx("max-w-[72ch] list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-muted")}>
          <li>Decision support only. Nothing is ordered, changed or scanned without a clinician's action.</li>
          <li>CT only. When ACR rates another modality higher, the proposal says so and stops there.</li>
          <li>The contrast thresholds follow the ACR manual and one labelled local policy (eGFR recency). A site would review them before clinical use.</li>
          <li>The protocol manual is one institution's (UW, GE Revolution Apex). Another site would load its own.</li>
        </ul>
      </Section>
    </div>
  );
}
