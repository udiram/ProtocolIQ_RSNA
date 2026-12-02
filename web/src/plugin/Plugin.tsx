// The ProtocolIQ plugin as it sits inside the EHR: a guest with its own frame and colour. It is the same
// panel whether it fills the worklist's order workspace or is docked beside a patient chart.
import { X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import type { Brief, ContrastDecision, Passage, ProtocolRef, RecResult } from "../api";
import { PriorityFlag } from "../ehr/Chart";
import { ExamName } from "../exam";
import { IconButton, Tabs, cx, useWide } from "../ui";
import { ScannerConsole } from "./Console";
import { Recommendation, type ProposalStatus } from "./Recommendation";

export function PIQLogo({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="5" fill="var(--color-guest)" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" strokeWidth="2.6" />
      <circle cx="16" cy="16" r="3" fill="#fff" />
    </svg>
  );
}

export function PluginPanel({
  brief, preContrast, cache, setCache, onBriefChange, onPassages, onClose, onNext, docked, initialTab = "rec",
}: {
  /** Which view to open on: the tour links straight to the scanner setup. */
  initialTab?: "rec" | "console";
  brief: Brief;
  preContrast: ContrastDecision | null;
  cache: Map<string, RecResult>;
  setCache: (id: string, r: RecResult) => void;
  onBriefChange: (b: Brief) => void;
  onPassages: (p: Record<string, Passage>) => void;
  onClose?: () => void;
  onNext?: (() => void) | null;
  /** Docked beside a chart: a full-height side panel with a close button. */
  docked?: boolean;
}) {
  const [tab, setTab] = useState<"rec" | "console">(initialTab);
  const [protocol, setProtocol] = useState<ProtocolRef | null>(cache.get(brief.order.order_id)?.recommendation.protocol.value ?? null);
  const onProtocol = useCallback((p: ProtocolRef | null) => setProtocol(p), []);
  // the scanner setup follows the proposal's contrast answer, not everything the UW protocol can do
  const [contrast, setContrast] = useState<ContrastDecision | null>(cache.get(brief.order.order_id)?.recommendation.contrast ?? null);
  const onContrast = useCallback((d: ContrastDecision | null) => setContrast(d), []);
  const noContrast = contrast?.agent === "none";
  const register = useCallback((p: Passage) => onPassages({ [p.id]: p }), [onPassages]);
  const [proposal, setProposal] = useState<ProposalStatus>("idle");
  const meta = [brief.order.setting, brief.order.requester].filter(Boolean).join(" · ");
  const root = useRef<HTMLElement>(null);
  const wide = useWide(root, 860);

  const tabs = (
    <Tabs label="ProtocolIQ views" value={tab} onChange={setTab}
      items={[{ key: "rec", label: "Proposal" }, { key: "console", label: "Scanner setup", hint: protocol ? undefined : "Available once a protocol is chosen" }]} />
  );
  const brand = (
    <span className="flex shrink-0 items-center gap-2" title="ProtocolIQ is a plugin: it reads this order through CDS Hooks and FHIR">
      <PIQLogo size={18} />
      <span className="text-ui font-extrabold tracking-[-0.01em] text-guest">ProtocolIQ</span>
    </span>
  );
  const reason = <>{brief.order.reason ?? "No reason given"}{meta && <span className="text-mute"> · {meta}</span>}</>;

  return (
    <aside ref={root} aria-label="ProtocolIQ plugin"
      className={cx("guest flex flex-col bg-sheet max-sm:overflow-y-auto", docked
        ? "h-full border-l border-rule-strong shadow-pop lg:shadow-lift"
        // in the worklist the sheet is as tall as what it says: a clean proposal is a short label on the bench
        : "h-full border-rule-strong shadow-lift sm:h-auto sm:max-h-full sm:rounded-box sm:border")}>
      {wide ? (
        <header className="flex shrink-0 items-end gap-x-6 px-5">
          <div className="min-w-0 flex-1 pb-2 pt-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {brand}
              <h2 className="flex min-w-0 items-center gap-2 text-lead font-extrabold tracking-[-0.015em]"><PriorityFlag priority={brief.order.priority} size="md" /><ExamName text={brief.order.text} /></h2>
            </div>
            <p className="mt-0.5 text-ink-2">{reason}</p>
          </div>
          {tabs}
          {onClose && <IconButton label="Close ProtocolIQ" onClick={onClose} className="mb-1"><X className="size-4" /></IconButton>}
        </header>
      ) : (
        <header className="shrink-0 px-4 pt-3 sm:px-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">{brand}<span className="text-meta text-mute">Plugin · CDS Hooks</span></div>
              <h2 className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-lead font-extrabold leading-snug tracking-[-0.015em]">
                <PriorityFlag priority={brief.order.priority} size="md" />
                <ExamName text={brief.order.text} />
              </h2>
              <p className="mt-0.5 text-ink-2">{reason}</p>
            </div>
            {onClose && <IconButton label="Close ProtocolIQ" onClick={onClose}><X className="size-4" /></IconButton>}
          </div>
        </header>
      )}
      {!wide && <div className="sticky top-0 z-20 -mb-px mt-1.5 shrink-0 border-b border-rule bg-sheet px-4 sm:px-5">{tabs}</div>}
      {/* Both stay mounted so the live run keeps streaming while you look at the console.
          Each has its own scroller, so switching tabs never lands you halfway down the other one. */}
      {(["rec", "console"] as const).map((k) => (
        <div key={k} role="tabpanel" aria-label={k === "rec" ? "Proposal" : "Scanner setup"}
          className={cx("scroll-thin min-h-0 overflow-y-auto border-t border-rule max-sm:flex-none max-sm:overflow-visible", docked ? "flex-1" : "flex-1 sm:flex-initial", tab !== k && "hidden")}>
          {k === "rec"
            ? <Recommendation key={brief.order.order_id} brief={brief} preContrast={preContrast} cache={cache} setCache={setCache} onBriefChange={onBriefChange} onProtocol={onProtocol} onContrast={onContrast} onNext={onNext} onSetup={protocol ? () => setTab("console") : undefined} onStatus={setProposal} />
            : <ScannerConsole protocol={protocol} noContrast={noContrast} register={register} contrast={contrast} approval={brief.status === "approved" ? brief.approval : null} onProposal={() => setTab("rec")} proposal={proposal} />}
        </div>
      ))}
    </aside>
  );
}
