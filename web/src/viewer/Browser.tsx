// Study browser for the chart: every DICOM study for the patient, with series thumbnails and the
// matched report. Clicking a series opens the full-screen viewer.
import { FileText, ImageOff, Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Card, Skeleton } from "../ui";
import type { ImagingIndex } from "./types";
import { ImageViewer } from "./Viewer";

const cache = new Map<string, ImagingIndex>();

export function useImagingIndex(pid: string) {
  const [index, setIndex] = useState<ImagingIndex | null>(cache.get(pid) ?? null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (cache.has(pid)) { setIndex(cache.get(pid)!); return; }
    setIndex(null); setErr(null);
    fetch(`/api/imaging/${encodeURIComponent(pid)}`).then(async (r) => {
      if (!r.ok) throw new Error(r.statusText);
      return r.json();
    }).then((d: ImagingIndex) => { cache.set(pid, d); if (live) setIndex(d); }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [pid]);
  return { index, err };
}

export function ImagingBrowser({ pid, patientName, compact = false }: { pid: string; patientName: string; compact?: boolean }) {
  const { index, err } = useImagingIndex(pid);
  const [open, setOpen] = useState<{ study: string; series: string } | null>(null);
  // a series the server cannot render (a document filed under an image modality) is dropped from the grid
  const [dead, setDead] = useState<Set<string>>(new Set());
  const drop = (uid: string) => setDead((d) => new Set(d).add(uid));

  if (err) return <p className="text-[13px] text-risk">Could not reach the image server: {err}</p>;
  if (!index) return <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="aspect-square" />)}</div>;
  const RAD = new Set(["CT", "MR", "PT", "MG", "CR", "DX", "US", "NM", "XA"]);
  const withImages = index.studies
    .filter((s) => s.series.some((x) => x.image))
    .sort((a, b) => Number(b.modalities.some((m) => RAD.has(m))) - Number(a.modalities.some((m) => RAD.has(m))) || (b.date ?? "").localeCompare(a.date ?? ""));
  if (!withImages.length) {
    return <p className="flex items-center gap-2 text-[13px] text-muted"><ImageOff className="size-4" /> No DICOM images on the SIIM server for this patient.</p>;
  }

  const viewer = open && <ImageViewer index={index} patientName={patientName} initial={open} onClose={() => setOpen(null)} />;

  if (compact) {
    const tiles = withImages.flatMap((st) => st.series.filter((s) => s.image && !dead.has(s.uid)).slice(0, 2).map((s) => ({ st, s }))).slice(0, 8);
    return (
      <>
        <div className="scroll-thin flex gap-3 overflow-x-auto pb-1">
          {tiles.map(({ st, s }) => (
            <button key={s.uid} onClick={() => setOpen({ study: st.uid, series: s.uid })} className="group w-28 shrink-0 cursor-pointer text-left">
              <img src={`/api/imaging/thumb/${st.uid}/${s.uid}`} alt={`${s.modality} ${s.description ?? ""}`} loading="lazy" onError={() => drop(s.uid)}
                className="aspect-square w-28 rounded-lg border border-line bg-black object-cover transition-transform group-hover:scale-[1.02]" />
              <div className="mt-1 truncate text-[11.5px] text-fg-2">{s.description ?? st.description ?? s.modality}</div>
              <div className="num text-[10.5px] text-subtle">{s.modality} · {st.date}</div>
            </button>
          ))}
        </div>
        {viewer}
      </>
    );
  }

  return (
    <div className="space-y-4">
      {withImages.map((st) => {
        const imgs = st.series.filter((s) => s.image && !dead.has(s.uid));
        const other = st.series.length - imgs.length;
        if (!imgs.length) return null;
        const report = st.reports?.[0];
        return (
          <Card key={st.uid} className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-3">
              <Layers className="size-4 text-subtle" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-medium">{st.description ?? `${st.modalities.join("/")} study`}</div>
                <div className="num text-[11.5px] text-subtle">{st.date} · {imgs.length} image series{other ? ` · ${other} other object${other > 1 ? "s" : ""}` : ""}</div>
              </div>
              <div className="flex flex-wrap gap-1.5">{st.modalities.map((m) => <Badge key={m} tone="neutral">{m}</Badge>)}</div>
              {report && <Badge tone="info"><FileText className="size-3" /> Report</Badge>}
            </div>
            <div className="grid grid-cols-3 gap-3 p-4 sm:grid-cols-4 lg:grid-cols-6">
              {imgs.map((s) => (
                <button key={s.uid} onClick={() => setOpen({ study: st.uid, series: s.uid })} className="group cursor-pointer text-left" aria-label={`Open ${s.modality} ${s.description ?? "series"}`}>
                  <div className="relative overflow-hidden rounded-lg border border-line bg-black">
                    <img src={`/api/imaging/thumb/${st.uid}/${s.uid}`} alt="" loading="lazy" onError={() => drop(s.uid)} className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" />
                    <span className="num absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10.5px] text-white/80">{s.count}</span>
                  </div>
                  <div className="mt-1 truncate text-[12px] text-fg-2">{s.description ?? s.modality}</div>
                  <div className="text-[10.5px] text-subtle">{s.modality}</div>
                </button>
              ))}
            </div>
            {report && (
              <div className="border-t border-line px-4 py-3">
                <div className="text-[12px] font-medium text-fg-2">{report.title} <span className="num font-normal text-subtle">· {report.date}</span></div>
                <p className="mt-1 line-clamp-3 text-[12.5px] leading-relaxed text-muted">{report.text}</p>
              </div>
            )}
          </Card>
        );
      })}
      {viewer}
    </div>
  );
}
