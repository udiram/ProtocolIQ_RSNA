// Shared controls. One vocabulary for the whole app: square 4px corners, 1px rules, black ink on white.
import { AlertTriangle, BadgeCheck, Check, Loader2, Search, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Tone } from "./format";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/* ---------------------------------------------------------------- stickers and status */

type FlagTone = "risk" | "warn" | "ink" | "ok" | "guest";
const FLAG: Record<FlagTone, string> = {
  risk: "bg-risk text-white",
  warn: "bg-warn text-ink",
  ink: "bg-ink text-white",
  ok: "bg-ok text-white",
  guest: "bg-guest text-guest-ink",
};

/** An auxiliary sticker: solid, capitals, used only for exceptions a clinician must notice. */
export function Flag({ tone, children, size = "sm", className, title }: { tone: FlagTone; children: ReactNode; size?: "sm" | "md"; className?: string; title?: string }) {
  return (
    <span title={title}
      className={cx("caps inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[2px] leading-none",
        size === "sm" ? "h-[18px] px-1.5 text-meta" : "h-[22px] px-2 text-meta", FLAG[tone], className)}>
      {children}
    </span>
  );
}

// Status is never carried by the colour of a number or a word: a value that crosses a threshold gets a sticker beside it.
const TEXT: Record<Tone, string> = { ok: "text-ink", warn: "text-ink", risk: "text-ink", info: "text-ink-2", neutral: "text-mute", accent: "text-guest" };
export const toneText = (t: Tone) => TEXT[t];

/** Status in a table cell or fact line. Fine is plain text with a tick; anything else is a sticker. */
export function Status({ tone, children, size = "sm" }: { tone: Tone; children: ReactNode; size?: "sm" | "md" }) {
  if (tone === "risk" || tone === "warn") return <Flag tone={tone} size={size}>{children}</Flag>;
  if (tone === "ok") return <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-ok"><Check className="size-3.5" strokeWidth={3} aria-hidden />{children}</span>;
  return <span className="whitespace-nowrap text-mute">{children}</span>;
}

/** A quiet outlined tag for neutral facts (modality, source system). */
export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex h-5 items-center whitespace-nowrap rounded-[2px] border border-rule-strong px-1.5 text-meta font-medium text-ink-2", className)}>{children}</span>;
}

/* ---------------------------------------------------------------- buttons */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "solid" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({ variant = "outline", size = "md", loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-ctl font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        size === "sm" && "h-8 px-3 text-ui",
        size === "md" && "h-9 px-3.5 text-ui",
        size === "lg" && "h-11 px-5 text-ui",
        variant === "primary" && "bg-guest text-guest-ink hover:bg-guest-strong active:bg-guest-strong",
        variant === "solid" && "bg-ink text-white hover:bg-ink-2",
        variant === "outline" && "border border-rule-strong bg-sheet text-ink hover:border-ink hover:bg-panel",
        variant === "ghost" && "text-ink-2 hover:bg-hover hover:text-ink",
        variant === "danger" && "border border-rule-strong bg-sheet text-ink hover:border-ink hover:bg-panel",
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className, ...rest }: { label: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} aria-label={label} title={label}
      className={cx("grid size-8 shrink-0 cursor-pointer place-items-center rounded-ctl text-ink-2 transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40", className)}>
      {children}
    </button>
  );
}

/* ---------------------------------------------------------------- inputs */

export const inputCls =
  "w-full rounded-ctl border border-rule-strong bg-sheet px-3 text-ui text-ink outline-none transition-shadow placeholder:text-mute hover:border-ink-2 focus:border-(--focus) focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--focus)_20%,transparent)]";

export function SearchInput({ value, onChange, placeholder, label, className, inputRef }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string; inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className={cx("relative block", className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-mute" aria-hidden />
      <input ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className={cx(inputCls, "h-9 pl-8")} />
    </label>
  );
}

/* ---------------------------------------------------------------- tabs */

export function Tabs<K extends string>({ items, value, onChange, label, className }: {
  items: { key: K; label: ReactNode; count?: number | null; hint?: string }[]; value: K; onChange: (k: K) => void; label: string; className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cx("scroll-thin flex gap-5 overflow-x-auto", className)}>
      {items.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} title={t.hint}
          className={cx("relative -mb-px flex h-10 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 text-ui transition-colors",
            value === t.key ? "border-ink font-bold text-ink" : "border-transparent font-medium text-mute hover:text-ink")}>
          {t.label}
          {t.count != null && <span className={cx("font-medium", value === t.key ? "text-ink-2" : "text-mute")}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- bits */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}

/** A white sheet on the bench. The plain container; never nested inside another one. */
export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx("rounded-box border border-rule bg-sheet", className)}>
      {children}
    </div>
  );
}

/** A field label: sentence case, small, medium weight. Sits beside or above the value it names. */
export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-meta font-semibold text-mute", className)}>{children}</div>;
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mx-auto max-w-[46ch] px-6 py-12 text-center">
      {icon && <div className="mb-3 flex justify-center text-mute">{icon}</div>}
      <div className="text-ui font-bold">{title}</div>
      {children && <p className="mt-1 text-ui text-mute">{children}</p>}
    </div>
  );
}

/** True when the element is at least `min` pixels wide. Lets a panel choose its own layout wherever it is docked. */
export function useWide(ref: RefObject<HTMLElement | null>, min: number): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= min));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, min]);
  return wide;
}

/* ---------------------------------------------------------------- citations */

export interface SourceRequest {
  passageId: string | null | undefined;
  quote?: string | null;
  status?: "supported" | "unsupported";
  title?: string;
  fallbackSource?: string | null;
}

export const SourceContext = createContext<(r: SourceRequest) => void>(() => {});
export const useOpenSource = () => useContext(SourceContext);

/** A reference to a source page. Reads as a link; the tick means the quoted words were found on that page. */
export function CiteChip({
  passageId, quote, status, label, title,
}: {
  passageId: string | null | undefined;
  quote?: string | null;
  status?: "supported" | "unsupported";
  label: string;
  title?: string;
}) {
  const open = useOpenSource();
  const verified = status === "supported";
  const missing = !passageId;
  if (missing) return <span className="text-meta text-mute">No source cited</span>;
  return (
    <button
      type="button"
      onClick={() => open({ passageId, quote, status, title })}
      title={verified ? "Quote found on this page. Open the page." : "Quote not found word for word on this page. Open it to check."}
      className={cx("group inline-flex max-w-full cursor-pointer items-center gap-1 text-left text-meta font-semibold", verified ? "text-guest" : "text-ink")}
    >
      {verified ? <BadgeCheck className="size-3.5 shrink-0" aria-hidden /> : <AlertTriangle className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate underline decoration-current/30 underline-offset-[3px] group-hover:decoration-current">{label}</span>
      {!verified && <Flag tone="risk">Check</Flag>}
    </button>
  );
}

/* ---------------------------------------------------------------- dialog */

export function Sheet({
  open, onClose, title, children, side = "center", footer, flush,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  side?: "center" | "right";
  footer?: ReactNode;
  /** No padding around the body (the content brings its own). */
  flush?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>("input,textarea,button,[tabindex]")?.focus(), 30);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(t);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}>
      <div className="fade absolute inset-0 bg-ink/45" onClick={onClose} />
      <div
        ref={ref}
        className={cx(
          "absolute flex max-h-[100dvh] flex-col bg-sheet shadow-pop",
          side === "right" &&
            "sheet-up inset-x-0 bottom-0 max-h-[88dvh] rounded-t-box sm:slide-in sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[min(560px,100vw)] sm:rounded-none",
          side === "center" &&
            "sheet-up inset-x-0 bottom-0 max-h-[92dvh] rounded-t-box sm:inset-auto sm:left-1/2 sm:top-[8vh] sm:max-h-[84vh] sm:w-[min(600px,calc(100vw-32px))] sm:-translate-x-1/2 sm:rounded-box",
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-rule py-2.5 pl-5 pr-3">
          <div className="min-w-0 text-ui font-bold">{title}</div>
          <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
        </div>
        <div className={cx("scroll-thin min-h-0 flex-1 overflow-y-auto", !flush && "px-5 py-5")}>{children}</div>
        {footer && <div className="shrink-0 border-t border-rule px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}
