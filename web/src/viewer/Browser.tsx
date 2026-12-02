// Study browser for the chart: every DICOM study for the patient, with series thumbnails and the
// matched report. Clicking a series opens the full-screen viewer.
import { ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, Flag, Skeleton, Tag, cx } from "../ui";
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
  // ... and until a thumbnail has arrived its tile is a quiet placeholder, so a document that turns out not to be
  // an image never flashes as a black square before it goes
  const [ready, setReady] = useState<Set<string>>(new Set());
  const show = (uid: string) => setReady((d) => (d.has(uid) ? d : new Set(d).add(uid)));

  if (err) return <p className="font-medium text-ink" role="alert"><Flag tone="risk" className="mr-2 align-[1px]">Error</Flag>Could not reach the image server: {err}</p>;
  if (!index) return <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="aspect-square" />)}</div>;
  const RAD = new Set(["CT", "MR", "PT", "MG", "CR", "DX", "US", "NM", "XA"]);
  const withImages = index.studies
    .filter((s) => s.series.some((x) => x.image))
    .sort((a, b) => Number(b.modalities.some((m) => RAD.has(m))) - Number(a.modalities.some((m) => RAD.has(m))) || (b.date ?? "").localeCompare(a.date ?? ""));
  if (!withImages.length) {
    const none = <p className="flex items-center gap-2 text-mute"><ImageOff className="size-4" aria-hidden /> No DICOM images on the SIIM server for this patient.</p>;
    return compact ? none : <Card className="p-4">{none}</Card>;
  }

  const viewer = open && <ImageViewer index={index} patientName={patientName} initial={open} onClose={() => setOpen(null)} />;

  if (compact) {
    const tiles = withImages.flatMap((st) => st.series.filter((s) => s.image && !dead.has(s.uid)).slice(0, 2).map((s) => ({ st, s }))).slice(0, 8);
    if (!tiles.length) {  // every thumbnail failed: say so, and say where the reports are
      return <p className="flex items-center gap-2 text-mute" role="status"><ImageOff className="size-4 shrink-0" aria-hidden /> The images on file could not be displayed here. Reports, where there are any, are on the Imaging tab.</p>;
    }
    return (
      <>
        <div className="scroll-thin flex gap-3 overflow-x-auto pb-1">
          {tiles.map(({ st, s }) => (
            <button key={s.uid} onClick={() => setOpen({ study: st.uid, series: s.uid })} className="group w-28 shrink-0 cursor-pointer text-left">
              <img src={`/api/imaging/thumb/${st.uid}/${s.uid}`} alt={`${s.modality} ${s.description ?? ""}`} loading="lazy" onLoad={() => show(s.uid)} onError={() => drop(s.uid)}
                ref={(img) => { if (img?.complete && img.naturalWidth > 0) show(s.uid); }}
                className={cx("aspect-square w-28 rounded-[2px] object-cover ring-1 ring-rule-strong transition-shadow group-hover:ring-2 group-hover:ring-ink", ready.has(s.uid) ? "bg-black" : "skeleton")} />
              <div className="mt-1 truncate text-meta font-semibold">{s.description ?? st.description ?? s.modality}</div>
              <div className="text-meta text-mute">{s.modality} · {st.date}</div>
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
        // two different things, counted apart: objects that are not images at all, and image series the server
        // could not render or return just now (a document filed as an image, or a failed request: we cannot tell which)
        const nonImage = st.series.filter((s) => !s.image).length;
        const failed = st.series.filter((s) => s.image && dead.has(s.uid)).length;
        const report = st.reports?.[0];
        return (
          <Card key={st.uid} className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-rule px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{st.description ?? `${st.modalities.join("/")} study`}</div>
                <div className="text-meta text-mute">{st.date} · {imgs.length} image series{failed ? ` · ${failed} series could not be displayed` : ""}{nonImage ? ` · ${nonImage} non-image object${nonImage > 1 ? "s" : ""}` : ""}{report ? " · report on file" : ""}</div>
              </div>
              <div className="flex flex-wrap gap-1.5">{st.modalities.map((m) => <Tag key={m}>{m}</Tag>)}</div>
            </div>
            {!imgs.length && (
              <p className="flex items-start gap-2 px-4 py-3 text-ink-2" role="status">
                <ImageOff className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
                <span>No image from this study could be displayed here. The series may not be an image, or the image server did not return it.{report ? " The report is below." : ""}</span>
              </p>
            )}
            <div className={cx("grid grid-cols-3 gap-3 p-4 sm:grid-cols-4 lg:grid-cols-6", !imgs.length && "hidden")}>
              {imgs.map((s) => (
                <button key={s.uid} onClick={() => setOpen({ study: st.uid, series: s.uid })} className="group cursor-pointer text-left" aria-label={`Open ${s.modality} ${s.description ?? "series"}`}>
                  <div className={cx("relative overflow-hidden rounded-[2px] ring-1 ring-rule-strong transition-shadow group-hover:ring-2 group-hover:ring-ink", ready.has(s.uid) ? "bg-black" : "skeleton")}>
                    <img src={`/api/imaging/thumb/${st.uid}/${s.uid}`} alt="" loading="lazy" onLoad={() => show(s.uid)} onError={() => drop(s.uid)}
                      ref={(img) => { if (img?.complete && img.naturalWidth > 0) show(s.uid); }}
                      className={cx("aspect-square w-full object-cover transition-opacity duration-200", ready.has(s.uid) ? "opacity-100" : "opacity-0")} />
                    {ready.has(s.uid) && <span className="absolute bottom-1 right-1 bg-black/75 px-1 text-meta font-semibold text-white">{s.count}</span>}
                  </div>
                  <div className="mt-1 truncate text-meta font-semibold">{s.description ?? s.modality}</div>
                  <div className="text-meta text-mute">{s.modality}</div>
                </button>
              ))}
            </div>
            {report && (
              <div className="border-t border-rule bg-panel px-4 py-3">
                <div className="font-semibold">{report.title} <span className="font-normal text-mute">· {report.date}</span></div>
                <p className="mt-0.5 line-clamp-3 max-w-[100ch] text-ink-2">{report.text}</p>
              </div>
            )}
          </Card>
        );
      })}
      {viewer}
    </div>
  );
}
