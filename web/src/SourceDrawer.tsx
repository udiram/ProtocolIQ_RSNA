// The evidence viewer. PDF sources (UW protocol manual, ACR Contrast Manual) show the real page
// with the quoted text highlighted; ACR Appropriateness rows show as a structured card.
import { BadgeCheck, BookOpen, ChevronDown, ExternalLink, FileText, Maximize2, Minimize2, Radiation, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Passage } from "./api";
import { ratingTone, type Tone } from "./format";
import { Badge, Label, Sheet, cx, type SourceRequest } from "./ui";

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
  uw: "UW/GE CT Protocols",
  other: "Source",
};

/* ---------------------------------------------------------------- PDF page */

function PdfEvidence({ passage, quote }: { passage: Passage; quote?: string | null }) {
  const [full, setFull] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = `/api/evidence/page.jpg?pid=${encodeURIComponent(passage.id)}&q=${encodeURIComponent(quote ?? "")}${full ? "&full=1" : ""}`;
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src]);
  return (
    <div>
      <div className="flex items-center justify-between">
        <Label>{full ? `Page ${passage.page ?? ""}` : `From page ${passage.page ?? ""}`}</Label>
        <button
          onClick={() => setFull((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-[12.5px] text-muted transition-colors hover:bg-white/[0.06] hover:text-fg"
        >
          {full ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
          {full ? "Show excerpt" : "Full page"}
        </button>
      </div>
      <div className={cx("relative mt-2 overflow-hidden rounded-xl bg-white shadow-[0_12px_40px_-12px_rgba(0,0,0,.6)] ring-1 ring-white/10", full && "max-h-[70vh] overflow-y-auto")}>
        {!loaded && !failed && <div className="skeleton aspect-[16/7] w-full rounded-none" aria-hidden />}
        {failed ? (
          <p className="p-4 text-[13px] text-neutral-600">The page image could not be rendered.</p>
        ) : (
          <img
            key={src}
            src={src}
            alt={`${passage.doc}, page ${passage.page ?? ""}${quote ? `, with the quoted text highlighted: ${quote}` : ""}`}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={cx("block w-full transition-opacity duration-200", loaded ? "opacity-100" : "absolute inset-0 opacity-0")}
          />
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

const RATING_CLS: Record<Tone, string> = {
  ok: "bg-ok/15 text-ok ring-ok/30",
  warn: "bg-warn/15 text-warn ring-warn/30",
  risk: "bg-risk/15 text-risk ring-risk/30",
  neutral: "bg-white/5 text-muted ring-white/10",
  info: "",
  accent: "",
};

function AcrEvidence({ passage }: { passage: Passage }) {
  const a = useMemo(() => parseAcr(passage.text), [passage.text]);
  const topic = passage.doc.replace(/^ACR Appropriateness Criteria:\s*/, "");
  const rrlCount = (a.rrl?.match(/☢/g) || []).length;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-white/[0.02] p-4">
        <Label>Topic</Label>
        <div className="mt-1 text-[14.5px] font-medium leading-snug">{topic}</div>
        <Label className="mt-4">Clinical scenario{a.variantNo ? ` · variant ${a.variantNo}` : ""}</Label>
        <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{a.scenario}</p>
      </div>
      <div className="flex items-start gap-4 rounded-2xl border border-accent/25 bg-accent/[0.04] p-4">
        <span className={cx("num grid size-14 shrink-0 place-items-center rounded-2xl text-[26px] font-semibold ring-1 ring-inset", RATING_CLS[ratingTone(a.rating)])}>
          {a.rating ?? "–"}
        </span>
        <div className="min-w-0">
          <Label>Procedure</Label>
          <div className="mt-1 text-[15.5px] font-semibold leading-snug">{a.procedure}</div>
          <div className="mt-1 text-[13px] text-muted">{a.category} · rated {a.rating ?? "–"} of 9</div>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-line px-3.5 py-3">
          <dt><Label>Strength of evidence</Label></dt>
          <dd className="mt-1 text-[14px]">{a.soe ?? "—"}</dd>
        </div>
        <div className="rounded-xl border border-line px-3.5 py-3">
          <dt><Label className="flex items-center gap-1"><Radiation className="size-3" aria-hidden /> Radiation</Label></dt>
          <dd className="mt-1.5 flex items-center gap-2 text-[13px] text-fg-2">
            <span className="flex gap-[3px]" aria-hidden>
              {[0, 1, 2, 3, 4].map((i) => <span key={i} className={cx("h-3 w-1.5 rounded-full", i < rrlCount ? "bg-warn/80" : "bg-white/10")} />)}
            </span>
            <span className="num">{a.rrl?.replace(/[☢O]/g, "").trim() || "0 mSv"}</span>
          </dd>
        </div>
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
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-white/[0.02] p-4">
        <Label>Topic</Label>
        <div className="mt-1 text-[14.5px] font-medium leading-snug">{passage.doc.replace(/^ACR Appropriateness Criteria:\s*/, "")}</div>
        <Label className="mt-3">Clinical scenario · {passage.section}</Label>
        <p className="mt-1 text-[14px] leading-relaxed text-fg-2">{scenario}</p>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
        {rows.map((m, i) => {
          const r = Number(m[3]) || null;
          const hit = q && q.includes(m[1].toLowerCase().slice(0, 24));
          return (
            <li key={i} className={cx("flex items-center gap-3 px-3 py-2", hit && "bg-accent/[0.08]")}>
              <span className={cx("num grid size-7 shrink-0 place-items-center rounded-lg text-[13px] font-semibold ring-1 ring-inset", RATING_CLS[ratingTone(r)])}>{m[3]}</span>
              <span className="min-w-0 flex-1 text-[13px] text-fg-2">{m[1]}</span>
              <span className="shrink-0 text-[11.5px] text-subtle">{m[2]}</span>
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
      <div className="mt-2 whitespace-pre-wrap rounded-2xl border border-line bg-white/[0.02] p-4 text-[13.5px] leading-relaxed text-fg-2">
        {parts ? <>{parts[0]}<mark>{parts[1]}</mark>{parts[2]}</> : passage.text}
      </div>
      <p className="mt-2 text-[12px] text-subtle">From the patient's FHIR record on the SIIM server.</p>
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
    <div>
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] text-subtle hover:text-fg">
        <FileText className="size-3.5" aria-hidden /> Extracted text
        <ChevronDown className={cx("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="fade mt-2 space-y-2 rounded-xl border border-line bg-white/[0.02] p-3.5 text-[13px] leading-relaxed text-fg-2">
          {paras.map((p, i) => {
            const hit = q && p.replace(/\s+/g, " ").toLowerCase().includes(q.slice(0, 40));
            return (
              <p key={i} className={cx(hit && "-mx-2 rounded-lg bg-accent/10 px-2 py-1 text-fg ring-1 ring-accent/25")}>
                {p}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- drawer */

export function SourceDrawer({ req, passage, onClose }: { req: SourceRequest | null; passage?: Passage; onClose: () => void }) {
  const kind = kindOf(req?.passageId);
  const verified = req?.status === "supported";
  const openUrl = passage?.url ? (kind === "contrast" && passage.page ? `${passage.url}#page=${passage.page}` : passage.url) : null;

  return (
    <Sheet
      open={!!req}
      onClose={onClose}
      side="right"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <BookOpen className="size-4 shrink-0 text-accent" aria-hidden />
          <span className="truncate">{KIND_LABEL[kind]}</span>
        </span>
      }
    >
      {passage ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            {verified ? (
              <Badge tone="accent"><BadgeCheck className="size-3.5" /> Quote found in this source</Badge>
            ) : (
              <Badge tone="warn"><TriangleAlert className="size-3.5" /> Not found word-for-word on this page: check it</Badge>
            )}
            {passage.page != null && <Badge tone="neutral">Page {passage.page}</Badge>}
          </div>

          <div>
            <div className="text-[15px] font-medium leading-snug">{kind === "acr" ? "Rating table row" : kind === "acrv" ? "Rating table" : passage.doc}</div>
            {passage.section && kind !== "acr" && kind !== "acrv" && kind !== "patient" && <div className="mt-0.5 text-[13px] text-muted">{passage.section}</div>}
          </div>

          {kind === "acr" ? <AcrEvidence passage={passage} />
            : kind === "acrv" ? <AcrVariantEvidence passage={passage} quote={req?.quote} />
            : kind === "patient" ? <PatientEvidence passage={passage} quote={req?.quote} />
            : kind === "contrast" || kind === "uw" ? <PdfEvidence passage={passage} quote={req?.quote} /> : null}

          {req?.quote && (kind === "contrast" || kind === "uw") && (
            <figure>
              <Label>Quoted</Label>
              <blockquote className="mt-2 border-l-2 border-accent pl-3.5 text-[14px] leading-relaxed text-fg">{req.quote}</blockquote>
            </figure>
          )}

          <div className="flex flex-wrap items-center gap-4 border-t border-line pt-4">
            {openUrl && (
              <a href={openUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline">
                Open original <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
            {(kind === "contrast" || kind === "uw") && passage.text && <ExtractedText passage={passage} quote={req?.quote} />}
          </div>
        </div>
      ) : (
        <p className="text-[14px] text-muted">{req?.passageId ? "This passage is not loaded yet." : "No source was cited for this field."}</p>
      )}
    </Sheet>
  );
}
