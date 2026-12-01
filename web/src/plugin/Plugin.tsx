// The ProtocolIQ plugin as it sits inside the EHR: a docked panel with its own brand frame.
import { MonitorCog, Sparkles, X } from "lucide-react";
import { useCallback, useState } from "react";
import type { Brief, ContrastDecision, Passage, ProtocolRef, RecResult } from "../api";
import { cx } from "../ui";
import { ScannerConsole } from "./Console";
import { Recommendation } from "./Recommendation";

export function PIQLogo({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
      <rect width="32" height="32" rx="9" fill="#0f1a2e" stroke="#2a3f66" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#6ea8ff" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="3" fill="#6ea8ff" />
      <path d="M16 3.5v4M16 24.5v4M3.5 16h4M24.5 16h4" stroke="#6ea8ff" strokeOpacity=".5" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function PluginPanel({
  brief, patientName, preContrast, cache, setCache, onBriefChange, onPassages, onClose,
}: {
  brief: Brief;
  patientName: string;
  preContrast: ContrastDecision | null;
  cache: Map<string, RecResult>;
  setCache: (id: string, r: RecResult) => void;
  onBriefChange: (b: Brief) => void;
  onPassages: (p: Record<string, Passage>) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"rec" | "console">("rec");
  const [protocol, setProtocol] = useState<ProtocolRef | null>(cache.get(brief.order.order_id)?.recommendation.protocol.value ?? null);
  const onProtocol = useCallback((p: ProtocolRef | null) => setProtocol(p), []);
  const register = useCallback((p: Passage) => onPassages({ [p.id]: p }), [onPassages]);

  return (
    <aside aria-label="ProtocolIQ plugin" className="flex h-full flex-col bg-[#0e1119] shadow-[-24px_0_60px_-30px_rgba(0,0,0,.9)]">
      <div className="h-0.5 shrink-0 bg-gradient-to-r from-accent/0 via-accent to-accent/0" aria-hidden />
      <header className="flex items-start gap-3 border-b border-accent/15 px-4 py-3 sm:px-5">
        <PIQLogo />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold tracking-tight">Protocol<span className="text-accent">IQ</span></span>
            <span className="rounded-full bg-accent/10 px-2 py-px text-[10.5px] font-medium text-accent ring-1 ring-inset ring-accent/25">Plugin · CDS Hooks</span>
          </div>
          <div className="mt-0.5 truncate text-[12.5px] text-muted">{brief.order.text} · {patientName}</div>
        </div>
        <button onClick={onClose} aria-label="Close ProtocolIQ" className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:bg-white/5 hover:text-fg"><X className="size-4" /></button>
      </header>
      <div className="flex shrink-0 gap-1 border-b border-line px-3" role="tablist">
        {([["rec", "Recommendation", Sparkles], ["console", "Scanner setup", MonitorCog]] as const).map(([k, label, Icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx("relative flex cursor-pointer items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium transition-colors", tab === k ? "text-fg" : "text-muted hover:text-fg")}>
            <Icon className={cx("size-3.5", tab === k ? "text-accent" : "")} aria-hidden />
            {label}
            {k === "console" && !protocol && <span className="hidden text-[11px] text-subtle sm:inline">(after protocol)</span>}
            {tab === k && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" aria-hidden />}
          </button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Both stay mounted so the live run keeps streaming while you look at the console.
            Each has its own scroller, so switching tabs never lands you halfway down the other one. */}
        <div role="tabpanel" aria-label="Recommendation" className={cx("scroll-thin absolute inset-0 overflow-y-auto", tab !== "rec" && "hidden")}>
          <Recommendation key={brief.order.order_id} brief={brief} preContrast={preContrast} cache={cache} setCache={setCache}
            onBriefChange={onBriefChange} onProtocol={onProtocol} />
        </div>
        <div role="tabpanel" aria-label="Scanner setup" className={cx("scroll-thin absolute inset-0 overflow-y-auto", tab !== "console" && "hidden")}>
          <ScannerConsole protocol={protocol} register={register} />
        </div>
      </div>
      <footer className="shrink-0 border-t border-line px-4 py-2 text-[11px] text-subtle sm:px-5">
        Sources: ACR Appropriateness Criteria · ACR Manual on Contrast Media (2026) · UW/GE CT Protocols v11. Decision support only; the radiologist approves.
      </footer>
    </aside>
  );
}
