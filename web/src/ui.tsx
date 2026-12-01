import { AlertTriangle, BadgeCheck, Loader2, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { Tone } from "./format";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

const TONE: Record<Tone, string> = {
  ok: "text-ok bg-ok/10 ring-ok/25",
  warn: "text-warn bg-warn/10 ring-warn/25",
  risk: "text-risk bg-risk/10 ring-risk/30",
  info: "text-fg-2 bg-white/[0.04] ring-white/10",
  neutral: "text-muted bg-white/[0.04] ring-white/10",
  accent: "text-accent bg-accent/10 ring-accent/25",
};

export const DOT: Record<Tone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  risk: "bg-risk",
  info: "bg-info",
  neutral: "bg-subtle",
  accent: "bg-accent",
};

export function Badge({ tone = "neutral", children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium ring-1 ring-inset",
        TONE[tone],
        className,
      )}
    >
      {dot && <span className={cx("size-1.5 rounded-full", DOT[tone])} aria-hidden />}
      {children}
    </span>
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "solid" | "ghost" | "outline" | "danger";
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
        "inline-flex cursor-pointer select-none items-center justify-center gap-2 rounded-full font-medium transition-[background,border-color,color,transform,opacity] duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-10 px-4 text-[14px]",
        size === "lg" && "h-12 px-6 text-[15px]",
        variant === "primary" && "bg-accent text-accent-ink hover:bg-[#8fbcff] shadow-[0_0_0_1px_rgba(110,168,255,.45),0_8px_30px_-10px_rgba(110,168,255,.55)]",
        variant === "solid" && "bg-fg text-bg hover:bg-white",
        variant === "outline" && "border border-line-strong bg-white/[0.02] text-fg hover:border-[#4b4b53] hover:bg-white/[0.05]",
        variant === "ghost" && "text-muted hover:bg-white/[0.06] hover:text-fg",
        variant === "danger" && "border border-risk/40 text-risk hover:bg-risk/10",
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}

export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={cx("rounded-[var(--radius-card)] border border-line bg-card", className)}>
      {children}
    </div>
  );
}

export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-[11px] font-medium uppercase tracking-[0.08em] text-subtle", className)}>{children}</div>;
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

export function CiteChip({
  passageId,
  quote,
  status,
  label,
  title,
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
  return (
    <button
      type="button"
      onClick={() => open({ passageId, quote, status, title })}
      disabled={missing}
      title={verified ? "Quote verified in source" : missing ? "No source cited" : "Quote not found in source"}
      className={cx(
        "inline-flex h-6 max-w-full cursor-pointer items-center gap-1 rounded-full px-2 text-[11.5px] font-medium ring-1 ring-inset transition-colors",
        verified && "text-accent ring-accent/30 bg-accent/[0.07] hover:bg-accent/15",
        !verified && !missing && "text-risk ring-risk/35 bg-risk/[0.07] hover:bg-risk/15",
        missing && "cursor-default text-subtle ring-white/10",
      )}
    >
      {verified ? <BadgeCheck className="size-3.5 shrink-0" aria-hidden /> : <AlertTriangle className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{label}</span>
    </button>
  );
}

/* ---------------------------------------------------------------- sheet / modal */

export function Sheet({
  open,
  onClose,
  title,
  children,
  side = "center",
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  side?: "center" | "right";
  footer?: ReactNode;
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
      <div className="fade absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={ref}
        className={cx(
          "absolute flex max-h-[100dvh] flex-col border-line bg-panel shadow-2xl",
          side === "right" &&
            "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-3xl border-t sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[min(520px,100vw)] sm:rounded-none sm:border-l sm:border-t-0 sheet-up sm:slide-in",
          side === "center" &&
            "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-3xl border-t sm:inset-auto sm:left-1/2 sm:top-[8vh] sm:max-h-[84vh] sm:w-[min(620px,calc(100vw-32px))] sm:-translate-x-1/2 sm:rounded-3xl sm:border sheet-up",
        )}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0 text-[15px] font-semibold tracking-tight">{title}</div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:bg-white/[0.06] hover:text-fg"
          >
            <X className="size-4.5" />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="border-t border-line px-5 py-4 pb-[max(16px,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}
