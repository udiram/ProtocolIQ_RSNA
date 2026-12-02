// The evidence viewer. PDF sources (UW protocol manual, ACR Contrast Manual) show the real page with the
// quoted words highlighted; ACR Appropriateness rows show as the rating table they come from. The same view
// is used docked beside a proposal (wide screens) and as a drawer (everywhere else).
import { BadgeCheck, ChevronDown, ExternalLink, FileText, Maximize2, Minimize2, TriangleAlert } from "lucide-react";
import { createContext, useMemo, useState } from "react";
import type { Passage } from "./api";
import { ExamName } from "./exam";
import { Rating } from "./Parts";
import { Flag, Label, Sheet, cx, type SourceRequest } from "./ui";

export const PassagesContext = createContext<Record<string, Passage>>({});

type Kind = "acr" | "acrv" | "contrast" | "uw" | "patient" | "other";

function kindOf(id: string | null | undefined): Kind {
  if (!id) return "other";
  if (id.startsWith("acr:")) return "acr";
  if (id.startsWith("acrv:")) return "acrv";
  if (id.startsWith("acrcm")) return "contrast";
  if (id.startsWith("patient:")) return "patient";
  if (id.startsWith("uw:")) return "uw";
  return "other";
}

const KIND_LABEL: Record<Kind, string> = {
  acr: "ACR Appropriateness Criteria",
  acrv: "ACR Appropriateness Criteria",
  patient: "Patient record",
  contrast: "ACR Manual on Contrast Media",
  uw: "UW/GE CT Protocols v11",
  other: "Source",
};

/* ---------------------------------------------------------------- PDF page */

function PdfEvidence({ passage, quote, full }: { passage: Passage; quote?: string | null; full: boolean }) {
  // Which image has loaded (or failed) is remembered by its address, not reset in an effect: a page already in the
  // browser's cache fires its load event before a reset effect would run, and the page then stayed hidden for good.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = `/api/evidence/page.jpg?pid=${encodeURIComponent(passage.id)}&q=${encodeURIComponent(quote ?? "")}${full ? "&full=1" : ""}`;
  const loaded = loadedSrc === src, failed = failedSrc === src;
  return (
    <div>
      <div className={cx("relative overflow-hidden rounded-[2px] bg-white shadow-lift ring-1 ring-rule", full && "max-h-[70vh] overflow-y-auto")}>
        {!loaded && !failed && <div className="skeleton aspect-[16/7] w-full rounded-none" aria-hidden />}
        {failed ? (
          <p className="p-4 text-ui text-mute">The page image could not be rendered. Use “Open original”.</p>
        ) : (
          <img key={src} src={src}
            alt={`${passage.doc}, page ${passage.page ?? ""}${quote ? `, with the quoted text highlighted: ${quote}` : ""}`}
            ref={(img) => { if (img?.complete && img.naturalWidth > 0) setLoadedSrc(src); }}
            onLoad={() => setLoadedSrc(src)} onError={() => setFailedSrc(src)}
            className={cx("block w-full transition-opacity duration-200", loaded ? "opacity-100" : "absolute inset-0 opacity-0")} />
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- ACR row */

function parseAcr(text: string) {
  const get = (k: string) => text.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1]?.trim();
  const variant = text.match(/^Variant (\d+):\s*(.+)$/m);
  return {
    variantNo: variant?.[1],
    scenario: variant?.[2],
    procedure: get("Procedure"),
    category: get("Appropriateness Category"),
    rating: Number(get("Rating")) || null,
    soe: get("Strength of evidence"),
    rrl: get("Adult relative radiation level"),
  };
}

function Scenario({ topic, label, scenario }: { topic: string; label: string; scenario?: string }) {
  return (
    <dl className="space-y-3">
      <div><dt><Label>Topic</Label></dt><dd className="mt-0.5 font-semibold">{topic}</dd></div>
      <div><dt><Label>{label}</Label></dt><dd className="mt-0.5 text-ink-2">{scenario}</dd></div>
    </dl>
  );
}

function AcrEvidence({ passage }: { passage: Passage }) {
  const a = useMemo(() => parseAcr(passage.text), [passage.text]);
  const topic = passage.doc.replace(/^ACR Appropriateness Criteria:\s*/, "");
  return (
    <div className="space-y-4">
      <Scenario topic={topic} label={`Clinical scenario${a.variantNo ? ` · variant ${a.variantNo}` : ""}`} scenario={a.scenario} />
      <div className="border-y-2 border-ink py-3">
        <Label>Rated procedure</Label>
        <div className="mt-1 text-lead font-bold leading-snug">{a.procedure && <ExamName text={a.procedure} />}</div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1"><Rating r={a.rating} /><span className="text-ink-2">{a.category}</span></div>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        <div><dt><Label>Strength of evidence</Label></dt><dd className="mt-0.5">{a.soe ?? "Not stated"}</dd></div>
        <div><dt><Label>Adult radiation level</Label></dt><dd className="mt-0.5">{a.rrl?.replace(/[☢O]/g, "").trim() || "0 mSv"}</dd></div>
      </dl>
    </div>
  );
}

function splitOnQuote(text: string, quote?: string | null): [string, string, string] | null {
  if (!quote) return null;
  const words = quote.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return null;
  const m = new RegExp(words.join("\\s+"), "i").exec(text);
  return m ? [text.slice(0, m.index), m[0], text.slice(m.index + m[0].length)] : null;
}

/* ---------------------------------------------------------------- ACR scenario table, patient record */

function AcrVariantEvidence({ passage, quote }: { passage: Passage; quote?: string | null }) {
  const lines = passage.text.split("\n");
  const scenario = lines[0]?.replace(/^Variant \d+:\s*/, "");
  const rows = lines.slice(1).map((l) => l.match(/^- (.*): (.*), rating (\S+)$/)).filter(Boolean) as RegExpMatchArray[];
  const q = (quote ?? "").toLowerCase();
  return (
    <div className="space-y-4">
      <Scenario topic={passage.doc.replace(/^ACR Appropriateness Criteria:\s*/, "")} label={`Clinical scenario · ${passage.section ?? ""}`} scenario={scenario} />
      <ul className="border-t-2 border-ink">
        {rows.map((m, i) => {
          const hit = !!q && q.includes(m[1].toLowerCase().slice(0, 24));
          return (
            <li key={i} className={cx("flex items-center gap-3 border-b border-rule py-2", hit && "bg-hl/35")}>
              <Rating r={Number(m[3]) || null} />
              <ExamName text={m[1]} className="min-w-0 flex-1" />
              <span className="shrink-0 text-meta text-mute">{m[2]}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PatientEvidence({ passage, quote }: { passage: Passage; quote?: string | null }) {
  const parts = useMemo(() => splitOnQuote(passage.text, quote), [passage.text, quote]);
  return (
    <div>
      <Label>{passage.section}</Label>
      <div className="mt-2 whitespace-pre-wrap rounded-ctl border border-rule bg-panel p-4 leading-relaxed text-ink-2">
        {parts ? <>{parts[0]}<mark>{parts[1]}</mark>{parts[2]}</> : passage.text}
      </div>
      <p className="mt-2 text-meta text-mute">From the patient's FHIR record on the SIIM server.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- extracted text (fallback / transparency) */

function ExtractedText({ passage, quote }: { passage: Passage; quote?: string | null }) {
  const [open, setOpen] = useState(false);
  const paras = useMemo(() => {
    // Re-flow PDF line breaks into paragraphs; keep list items and short headings on their own line.
    const lines = passage.text.split("\n").map((l) => l.trim()).filter(Boolean);
    const out: string[] = [];
    for (const l of lines) {
      const prev = out.at(-1);
      const startsBlock = /^([•▪\-–]|\d+\.|Series \d|Recon \d|[A-Z][A-Za-z /&]{2,30}$)/.test(l);
      if (prev && !startsBlock && !/[.:;)]$/.test(prev)) out[out.length - 1] = `${prev} ${l}`;
      else out.push(l);
    }
    return out;
  }, [passage.text]);
  const q = (quote ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return (
    <div className="w-full">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex cursor-pointer items-center gap-1.5 text-meta font-semibold text-ink-2 hover:text-ink">
        <FileText className="size-3.5" aria-hidden /> Extracted text
        <ChevronDown className={cx("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="fade mt-2 space-y-2 rounded-ctl border border-rule bg-panel p-3.5 leading-relaxed text-ink-2">
          {paras.map((p, i) => {
            const hit = !!q && p.replace(/\s+/g, " ").toLowerCase().includes(q.slice(0, 40));
            return <p key={i} className={cx(hit && "-mx-1.5 rounded-[2px] bg-hl/60 px-1.5 py-0.5 text-ink")}>{p}</p>;
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- the view */

export function sourceKindLabel(id: string | null | undefined) {
  return KIND_LABEL[kindOf(id)];
}

export function SourceView({ req, passage }: { req: SourceRequest; passage?: Passage }) {
  const kind = kindOf(req.passageId);
  const verified = req.status === "supported";
  const [fullFor, setFullFor] = useState<string | null>(null);
  const openUrl = passage?.url ? (kind === "contrast" && passage.page ? `${passage.url}#page=${passage.page}` : passage.url) : null;
  if (!passage) return <p className="text-ui text-mute">{req.passageId ? "Loading this passage…" : "No source was cited for this field."}</p>;
  const pdf = kind === "contrast" || kind === "uw";
  const full = fullFor === passage.id; // the choice belongs to one page: opening another citation goes back to the excerpt
  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {verified ? (
            <span className="inline-flex items-center gap-1.5 text-meta font-bold text-guest"><BadgeCheck className="size-4" aria-hidden /> Quote found in this source</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-meta font-semibold text-ink-2"><Flag tone="warn"><TriangleAlert className="size-3" aria-hidden />Check</Flag> Not found word for word on this page</span>
          )}
          {passage.page != null && <span className="text-meta text-mute">Page {passage.page}</span>}
          {pdf && (
            <button onClick={() => setFullFor(full ? null : passage.id)} aria-pressed={full} className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-meta font-semibold text-ink-2 hover:text-ink">
              {full ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
              {full ? "Show excerpt" : "Full page"}
            </button>
          )}
        </div>
        <div className="mt-2 font-bold leading-snug">{kind === "acr" ? "ACR rating table row" : kind === "acrv" ? "ACR rating table" : passage.doc}</div>
        {passage.section && pdf && <div className="text-ui text-ink-2">{passage.section}</div>}
      </div>

      {kind === "acr" ? <AcrEvidence passage={passage} />
        : kind === "acrv" ? <AcrVariantEvidence passage={passage} quote={req.quote} />
        : kind === "patient" ? <PatientEvidence passage={passage} quote={req.quote} />
        : pdf ? <PdfEvidence passage={passage} quote={req.quote} full={full} /> : null}

      {req.quote && pdf && (
        <figure>
          <Label>Quoted</Label>
          <blockquote className="mt-1.5 text-ui leading-relaxed"><mark>{req.quote}</mark></blockquote>
        </figure>
      )}

      {(openUrl || (pdf && passage.text)) && (
        <div className="flex flex-wrap items-start gap-x-5 gap-y-3 border-t border-rule pt-3">
          {openUrl && (
            <a href={openUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-meta font-semibold text-guest underline decoration-guest/30 underline-offset-[3px] hover:decoration-guest">
              Open original <ExternalLink className="size-3.5" aria-hidden />
            </a>
          )}
          {pdf && passage.text && <ExtractedText passage={passage} quote={req.quote} />}
        </div>
      )}
    </div>
  );
}

export function SourceDrawer({ req, passage, onClose }: { req: SourceRequest | null; passage?: Passage; onClose: () => void }) {
  return (
    <Sheet open={!!req} onClose={onClose} side="right" title={sourceKindLabel(req?.passageId)}>
      {req && <SourceView req={req} passage={passage} />}
    </Sheet>
  );
}
