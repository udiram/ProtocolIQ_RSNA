// Grounded chat: answers stream in, and every cited sentence carries numbered chips that open the
// exact source (the PDF page highlighted, the ACR table, or the patient record section).
import { ArrowUp, BookOpen, Loader2, RotateCcw, Sparkles, Square } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Passage } from "../api";
import { cx, useOpenSource } from "../ui";

interface Cite { doc: number; cited: string }
interface Block { text: string; cites: Cite[] }
interface Msg { role: "user" | "assistant"; text: string; blocks?: Block[]; sources?: Passage[]; error?: string; pending?: boolean; stage?: string }

/* ---------------------------------------------------------------- SSE over POST */

async function streamChat(url: string, body: unknown, on: (ev: string, data: any) => void, signal: AbortSignal) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = chunk.match(/^event: (.*)$/m)?.[1];
      const data = chunk.match(/^data: (.*)$/m)?.[1];
      if (ev && data) on(ev, JSON.parse(data));
    }
  }
}

/* ---------------------------------------------------------------- rendering */

function sourceTitle(p: Passage): string {
  if (p.id.startsWith("patient:")) return `Patient record · ${p.section}`;
  if (p.id.startsWith("uw:")) return `UW protocols · ${(p.section ?? "").replace(/\s*\(GE #.*\)$/, "")}${p.page ? ` · p.${p.page}` : ""}`;
  if (p.id.startsWith("acrcm")) return `ACR Contrast Manual · ${p.section ?? ""}${p.page ? ` · p.${p.page}` : ""}`;
  if (p.id.startsWith("acrv:") || p.id.startsWith("acr:")) return `${p.doc.replace("ACR Appropriateness Criteria: ", "ACR AC · ")} · ${p.section ?? ""}`;
  return p.doc;
}

function inline(text: string, key: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={`${key}-${i}`} className="font-semibold text-fg">{part.slice(2, -2)}</strong> : <Fragment key={`${key}-${i}`}>{part}</Fragment>);
}

/** Markdown-lite with citation markers ⟦n:idx⟧ placed where a cited block ends. */
function Answer({ blocks, sources, numbering, onCite }: { blocks: Block[]; sources: Passage[]; numbering: Map<number, number>; onCite: (doc: number, cited: string) => void }) {
  const marks: { doc: number; cited: string }[] = [];
  let text = "";
  for (const b of blocks) {
    text += b.text;
    const seen = new Set<number>();
    for (const c of b.cites) {
      if (seen.has(c.doc) || !sources[c.doc]) continue;
      seen.add(c.doc);
      marks.push(c);
      text += `⟦${marks.length - 1}⟧`;
    }
  }
  const chip = (m: number) => {
    const c = marks[m];
    const n = numbering.get(c.doc) ?? 0;
    return (
      <button key={`c${m}`} onClick={() => onCite(c.doc, c.cited)} title={sourceTitle(sources[c.doc])}
        className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px cursor-pointer items-center justify-center rounded-md bg-accent/12 px-1 align-middle text-[10.5px] font-semibold text-accent ring-1 ring-inset ring-accent/30 transition-colors hover:bg-accent/25">
        {n}
      </button>
    );
  };
  const withChips = (line: string, key: string): ReactNode[] =>
    line.split(/(⟦\d+⟧)/g).flatMap<ReactNode>((part, i) => {
      const m = part.match(/^⟦(\d+)⟧$/);
      return m ? [chip(Number(m[1]))] : inline(part, `${key}-${i}`);
    });

  const lines = text.split("\n");
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    out.push(list.ordered
      ? <ol key={`l${out.length}`} className="my-1.5 list-decimal space-y-1 pl-5">{list.items}</ol>
      : <ul key={`l${out.length}`} className="my-1.5 list-disc space-y-1 pl-5">{list.items}</ul>);
    list = null;
  };
  lines.forEach((ln, i) => {
    const bullet = ln.match(/^\s*[-*•]\s+(.*)/);
    const num = ln.match(/^\s*\d+[.)]\s+(.*)/);
    if (bullet || num) {
      const ordered = !!num;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(<li key={i}>{withChips((bullet ?? num)![1], `li${i}`)}</li>);
      return;
    }
    flush();
    if (!ln.trim()) return;
    const h = ln.match(/^#+\s+(.*)/);
    out.push(h ? <p key={i} className="mt-2 font-semibold text-fg">{withChips(h[1], `h${i}`)}</p> : <p key={i}>{withChips(ln, `p${i}`)}</p>);
  });
  flush();
  return <div className="space-y-2 text-[14px] leading-relaxed text-fg-2">{out}</div>;
}

function AssistantMessage({ m, onCite }: { m: Msg; onCite: (src: Passage, cited: string) => void }) {
  const sources = m.sources ?? [];
  const blocks = m.blocks ?? [];
  // number sources in order of first citation
  const numbering = new Map<number, number>();
  for (const b of blocks) for (const c of b.cites) if (!numbering.has(c.doc) && sources[c.doc]) numbering.set(c.doc, numbering.size + 1);
  const cited = [...numbering.entries()].sort((a, b) => a[1] - b[1]);
  const firstQuote = (doc: number) => blocks.flatMap((b) => b.cites).find((c) => c.doc === doc)?.cited ?? "";
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent/12 ring-1 ring-accent/30"><Sparkles className="size-3.5 text-accent" /></span>
      <div className="min-w-0 flex-1">
        {m.error ? <p className="text-[13.5px] text-risk">{m.error}</p>
          : blocks.length ? <Answer blocks={blocks} sources={sources} numbering={numbering} onCite={(d, c) => onCite(sources[d], c)} />
          : <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 className="size-3.5 animate-spin text-accent" /> {m.stage ?? `Searching ${sources.length ? `${sources.length} passages` : "the sources"}…`}</p>}
        {m.pending && blocks.length > 0 && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent/70" />}
        {!m.pending && cited.length > 0 && (
          <div className="mt-3 space-y-1 border-t border-line pt-2.5">
            {cited.map(([doc, n]) => (
              <button key={doc} onClick={() => onCite(sources[doc], firstQuote(doc))}
                className="flex w-full cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted transition-colors hover:bg-white/[0.04] hover:text-fg">
                <span className="num mt-px grid h-[16px] min-w-[16px] place-items-center rounded bg-accent/12 px-1 text-[10px] font-semibold text-accent">{n}</span>
                <span className="min-w-0 truncate">{sourceTitle(sources[doc])}</span>
              </button>
            ))}
          </div>
        )}
        {!m.pending && !m.error && blocks.length > 0 && cited.length === 0 && (
          <p className="mt-2 text-[12px] text-warn">No sources were cited in this answer: treat it with caution.</p>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- component */

export function Chat({
  endpoint, suggestions, placeholder, intro, onPassages, compact = false, seed,
}: {
  seed?: { q: string; n: number } | null;
  endpoint: string;
  suggestions: string[];
  placeholder: string;
  intro: ReactNode;
  onPassages: (p: Record<string, Passage>) => void;
  compact?: boolean;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const open = useOpenSource();

  useEffect(() => { setMsgs([]); ctrl.current?.abort(); }, [endpoint]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs]);

  const ask = useCallback(async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    setBusy(true);
    const history = msgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.role === "user" ? m.text : (m.blocks ?? []).map((b) => b.text).join("") }));
    setMsgs((all) => [...all, { role: "user", text: question }, { role: "assistant", text: "", blocks: [], pending: true }]);
    const update = (f: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), f(all[all.length - 1])]);
    ctrl.current = new AbortController();
    try {
      await streamChat(endpoint, { question, history }, (ev, d) => {
        if (ev === "stage") update((m) => ({ ...m, stage: d.label }));
        else if (ev === "sources") {
          const ps = d.passages as Passage[];
          onPassages(Object.fromEntries(ps.map((p) => [p.id, p])));
          update((m) => ({ ...m, sources: ps, stage: `Reading ${ps.length} passages…` }));
        } else if (ev === "block") update((m) => ({ ...m, blocks: [...(m.blocks ?? []), { text: "", cites: [] }] }));
        else if (ev === "text") update((m) => {
          const bs = [...(m.blocks ?? [])];
          const b = bs[d.i] ?? { text: "", cites: [] };
          bs[d.i] = { ...b, text: b.text + d.text };
          return { ...m, blocks: bs };
        });
        else if (ev === "cite") update((m) => {
          const bs = [...(m.blocks ?? [])];
          const b = bs[d.i] ?? { text: "", cites: [] };
          bs[d.i] = { ...b, cites: [...b.cites, { doc: d.doc, cited: d.cited }] };
          return { ...m, blocks: bs };
        });
        else if (ev === "error") update((m) => ({ ...m, error: d.message, pending: false }));
      }, ctrl.current.signal);
      update((m) => ({ ...m, pending: false }));
    } catch (e) {
      if ((e as Error).name !== "AbortError") update((m) => ({ ...m, pending: false, error: (e as Error).message }));
      else update((m) => ({ ...m, pending: false }));
    } finally {
      setBusy(false);
    }
  }, [busy, msgs, endpoint, onPassages]);

  const lastSeed = useRef<number | null>(null);
  useEffect(() => {
    if (seed && seed.n !== lastSeed.current) { lastSeed.current = seed.n; ask(seed.q); }
  }, [seed, ask]);

  const onCite = (src: Passage, cited: string) => {
    if (!src) return;
    onPassages({ [src.id]: src });
    open({ passageId: src.id, quote: cited, status: "supported" });
  };

  return (
    <div className={cx("flex min-h-0 flex-col", compact ? "h-[min(640px,calc(100dvh-260px))]" : "h-full")}>
      <div ref={scroller} className="scroll-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-1 pb-4">
        {msgs.length === 0 ? (
          <div className="fade pt-2">
            {intro}
            <div className="mt-4 flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button key={s} onClick={() => ask(s)} className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-left text-[13px] text-fg-2 transition-colors hover:border-accent/40 hover:bg-accent/[0.05] hover:text-fg">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : msgs.map((m, i) => m.role === "user"
          ? <div key={i} className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-br-md bg-raised px-3.5 py-2 text-[14px] text-fg ring-1 ring-line-strong">{m.text}</div></div>
          : <AssistantMessage key={i} m={m} onCite={onCite} />)}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="relative shrink-0 pt-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(input); } }}
          rows={1}
          placeholder={placeholder}
          aria-label={placeholder}
          className="block max-h-40 min-h-12 w-full resize-none rounded-2xl border border-line-strong bg-white/[0.03] py-3 pl-4 pr-24 text-[14px] placeholder:text-subtle focus:border-accent/60 focus:outline-none"
        />
        <div className="absolute bottom-2 right-2 flex items-center gap-1">
          {msgs.length > 0 && !busy && (
            <button type="button" onClick={() => setMsgs([])} title="New conversation" className="grid size-8 cursor-pointer place-items-center rounded-full text-muted hover:bg-white/5 hover:text-fg"><RotateCcw className="size-4" /></button>
          )}
          {busy ? (
            <button type="button" onClick={() => ctrl.current?.abort()} title="Stop" className="grid size-8 cursor-pointer place-items-center rounded-full bg-white/10 text-fg"><Square className="size-3.5" /></button>
          ) : (
            <button type="submit" disabled={!input.trim()} title="Ask" className="grid size-8 cursor-pointer place-items-center rounded-full bg-accent text-accent-ink transition-opacity disabled:opacity-40"><ArrowUp className="size-4" /></button>
          )}
        </div>
      </form>
      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-subtle"><BookOpen className="size-3" /> Answers come only from the cited sources. Numbers open the exact passage.</p>
    </div>
  );
}
