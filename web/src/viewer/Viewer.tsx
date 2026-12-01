// A native-feeling DICOM viewer. Grayscale images arrive as real pixel values (e.g. Hounsfield units)
// and are windowed in the browser; colour images arrive as JPEG. Mouse, touch and keyboard.
import {
  Contrast, FileText, Hand, Layers, Loader2, Maximize, Minimize, MoveVertical, Pause, Play, RotateCcw, Search, SunMedium, X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImagingIndex, ImagingStudy, SeriesMeta } from "./types";
import { cx } from "../ui";

type Tool = "scroll" | "wl" | "pan" | "zoom";
type Gray = { kind: "gray"; data: Int16Array | Uint16Array; rows: number; cols: number; scale: number; offset: number; min: number; max: number };
type Color = { kind: "color"; img: ImageBitmap };
type Frame = Gray | Color;

const CT_PRESETS: { key: string; label: string; c: number; w: number }[] = [
  { key: "1", label: "Soft tissue", c: 40, w: 400 },
  { key: "2", label: "Lung", c: -600, w: 1500 },
  { key: "3", label: "Bone", c: 400, w: 1800 },
  { key: "4", label: "Brain", c: 40, w: 80 },
  { key: "5", label: "Liver", c: 60, w: 160 },
  { key: "6", label: "Mediastinum", c: 50, w: 350 },
];

/* ---------------------------------------------------------------- frame loading */

async function loadFrame(meta: SeriesMeta, i: number, signal: AbortSignal): Promise<Frame> {
  const s = meta.slices[i];
  if (meta.kind === "color") {
    const r = await fetch(`/api/imaging/color/${meta.study}/${meta.series}/${s.instance}/${s.frame}`, { signal });
    if (!r.ok) throw new Error(`image ${r.status}`);
    return { kind: "color", img: await createImageBitmap(await r.blob()) };
  }
  const r = await fetch(`/api/imaging/frame/${meta.study}/${meta.series}/${s.instance}/${s.frame}?slope=${s.slope}&intercept=${s.intercept}`, { signal });
  if (!r.ok) throw new Error(`image ${r.status}`);
  const buf = await r.arrayBuffer();
  const h = (k: string) => Number(r.headers.get(k));
  const dtype = r.headers.get("X-Dtype");
  return {
    kind: "gray",
    data: dtype === "int16" ? new Int16Array(buf) : new Uint16Array(buf),
    rows: h("X-Rows"), cols: h("X-Cols"), scale: h("X-Scale") || 1, offset: h("X-Offset") || 0, min: h("X-Min"), max: h("X-Max"),
  };
}

/* ---------------------------------------------------------------- the viewport */

function useFrames(meta: SeriesMeta | null) {
  const cache = useRef(new Map<number, Frame>());
  const inflight = useRef(new Map<number, Promise<Frame>>());
  const tries = useRef(new Map<number, number>());
  const failed = useRef(new Set<number>());
  const ctrl = useRef<AbortController | null>(null);
  const [, bump] = useState(0);
  useEffect(() => {
    cache.current = new Map();
    inflight.current = new Map();
    tries.current = new Map();
    failed.current = new Set();
    ctrl.current?.abort();
    ctrl.current = new AbortController();
    bump((x) => x + 1);
    return () => ctrl.current?.abort();
  }, [meta]);

  const get = useCallback((i: number) => {
    if (!meta || i < 0 || i >= meta.slices.length) return null;
    const hit = cache.current.get(i);
    if (hit) return hit;
    if (!inflight.current.has(i) && !failed.current.has(i) && ctrl.current) {
      const signal = ctrl.current.signal;
      const p = loadFrame(meta, i, signal);
      inflight.current.set(i, p);
      p.then((f) => { cache.current.set(i, f); inflight.current.delete(i); bump((x) => x + 1); })
        .catch(() => {
          if (signal.aborted) return;
          // a busy image server: wait a little longer each time, then give up and say so
          const n = (tries.current.get(i) ?? 0) + 1;
          tries.current.set(i, n);
          if (n >= 3) { failed.current.add(i); inflight.current.delete(i); bump((x) => x + 1); return; }
          setTimeout(() => { inflight.current.delete(i); if (!signal.aborted) bump((x) => x + 1); }, 700 * n);
        });
    }
    return null;
  }, [meta]);

  const retry = useCallback((i: number) => { failed.current.delete(i); tries.current.delete(i); bump((x) => x + 1); }, []);

  // prefetch outward from the current slice, 4 at a time, and keep memory bounded
  const prefetch = useCallback((center: number) => {
    if (!meta) return;
    const n = meta.slices.length;
    const want: number[] = [];
    for (let d = 0; d <= Math.min(40, n); d++) { if (center + d < n) want.push(center + d); if (d && center - d >= 0) want.push(center - d); }
    let active = inflight.current.size;
    for (const i of want) {
      if (active >= 4) break;
      if (!cache.current.has(i) && !inflight.current.has(i)) { get(i); active++; }
    }
    if (cache.current.size > 160) for (const k of cache.current.keys()) if (Math.abs(k - center) > 60) cache.current.delete(k);
  }, [meta, get]);

  return { get, prefetch, retry, loaded: cache.current, failed: failed.current };
}

function Viewport({ meta, patientName, study }: { meta: SeriesMeta; patientName: string; study: ImagingStudy }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const off = useRef<HTMLCanvasElement | null>(null);
  const [index, setIndex] = useState(Math.floor(meta.slices.length / 2));
  const [win, setWin] = useState<{ c: number; w: number } | null>(meta.window ? { c: meta.window.center, w: meta.window.width } : null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [invert, setInvert] = useState(meta.photometric === "MONOCHROME1" || meta.modality === "PT" || meta.modality === "NM");
  const [tool, setTool] = useState<Tool>(() => (matchMedia("(pointer: coarse)").matches ? "scroll" : "wl"));
  const [playing, setPlaying] = useState(false);
  const [bc, setBc] = useState({ b: 1, c: 1 }); // colour images: brightness / contrast
  const { get, prefetch, retry, loaded, failed } = useFrames(meta);
  const frame = get(index);
  const n = meta.slices.length;
  const isGray = meta.kind === "gray";
  const isCT = meta.modality === "CT";

  // auto window when the DICOM has none: from the first loaded frame's range
  useEffect(() => {
    if (!win && frame && frame.kind === "gray") {
      const lo = frame.min, hi = frame.max;
      setWin({ c: (lo + hi) / 2, w: Math.max(1, hi - lo) });
    }
  }, [frame, win]);

  useEffect(() => { prefetch(index); }, [index, prefetch, frame]);

  // draw
  useEffect(() => {
    const cv = canvasRef.current, wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const dpr = window.devicePixelRatio || 1;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`; }
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cv.width, cv.height);
    if (!frame) return;
    let src: CanvasImageSource, iw: number, ih: number;
    if (frame.kind === "gray") {
      iw = frame.cols; ih = frame.rows;
      if (!off.current) off.current = document.createElement("canvas");
      const o = off.current;
      if (o.width !== iw || o.height !== ih) { o.width = iw; o.height = ih; }
      const octx = o.getContext("2d")!;
      const img = octx.createImageData(iw, ih);
      const w = win ?? { c: (frame.min + frame.max) / 2, w: Math.max(1, frame.max - frame.min) };
      const lo = w.c - w.w / 2, span = w.w;
      // LUT over stored values: real = stored*scale + offset
      const signed = frame.data instanceof Int16Array;
      const lut = new Uint8ClampedArray(65536);
      for (let k = 0; k < 65536; k++) {
        const stored = signed ? k - 32768 : k;
        let g = ((stored * frame.scale + frame.offset - lo) / span) * 255;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        lut[k] = invert ? 255 - g : g;
      }
      const d = frame.data, px = img.data, add = signed ? 32768 : 0;
      for (let p = 0, q = 0; p < d.length; p++, q += 4) {
        const g = lut[d[p] + add];
        px[q] = g; px[q + 1] = g; px[q + 2] = g; px[q + 3] = 255;
      }
      octx.putImageData(img, 0, 0);
      src = o;
    } else {
      src = frame.img; iw = frame.img.width; ih = frame.img.height;
    }
    const fit = Math.min(cv.width / iw, cv.height / ih) * 0.96;
    const s = fit * zoom;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (frame.kind === "color") ctx.filter = `brightness(${bc.b}) contrast(${bc.c})${invert ? " invert(1)" : ""}`;
    ctx.translate(cv.width / 2 + pan.x * dpr, cv.height / 2 + pan.y * dpr);
    ctx.drawImage(src, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
    ctx.filter = "none";
  });

  // redraw on resize
  const [, tick] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(() => tick((x) => x + 1));
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // cine
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % n), 1000 / 12);
    return () => clearInterval(t);
  }, [playing, n]);

  const step = useCallback((d: number) => setIndex((i) => Math.max(0, Math.min(n - 1, i + d))), [n]);
  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); setWin(meta.window ? { c: meta.window.center, w: meta.window.width } : null); setBc({ b: 1, c: 1 }); };

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && typeof t.closest === "function" && t.closest("input,textarea,select")) return;
      if (["ArrowUp", "PageUp", "ArrowDown", "PageDown", "Home", "End", " "].includes(e.key)) e.preventDefault();
      if (e.key === "ArrowUp") step(-1);
      else if (e.key === "ArrowDown") step(1);
      else if (e.key === "PageUp") step(-10);
      else if (e.key === "PageDown") step(10);
      else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(n - 1);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(16, z * 1.25));
      else if (e.key === "-") setZoom((z) => Math.max(0.25, z / 1.25));
      else if (e.key.toLowerCase() === "r") reset();
      else if (e.key.toLowerCase() === "i") setInvert((v) => !v);
      else if (e.key === " ") setPlaying((p) => !p);
      else if (isCT) { const p = CT_PRESETS.find((x) => x.key === e.key); if (p) setWin({ c: p.c, w: p.w }); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  // pointer: tool on primary drag, pan on middle/right, pinch on two fingers
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ x: number; y: number; dist?: number } | null>(null);
  const acc = useRef(0);
  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last.current = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      last.current = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !last.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (last.current.dist) setZoom((z) => Math.max(0.25, Math.min(16, z * (dist / last.current!.dist!))));
      setPan((p) => ({ x: p.x + mid.x - last.current!.x, y: p.y + mid.y - last.current!.y }));
      last.current = { ...mid, dist };
      return;
    }
    const dx = e.clientX - last.current.x, dy = e.clientY - last.current.y;
    last.current = { x: e.clientX, y: e.clientY };
    const t: Tool = e.buttons === 4 || e.buttons === 2 ? "pan" : tool;
    if (t === "pan") setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    else if (t === "zoom") setZoom((z) => Math.max(0.25, Math.min(16, z * Math.exp(-dy / 200))));
    else if (t === "scroll") { acc.current += dy; const k = Math.trunc(acc.current / 6); if (k) { step(k); acc.current -= k * 6; } }
    else if (t === "wl") {
      if (isGray) setWin((w) => { const base = w ?? { c: 0, w: 400 }; const g = Math.max(1, base.w) / 200; return { c: base.c + dy * g, w: Math.max(1, base.w + dx * g * 2) }; });
      else setBc((v) => ({ b: Math.max(0.2, v.b - dy / 300), c: Math.max(0.2, v.c + dx / 300) }));
    }
  };
  const onUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); last.current = pointers.current.size ? { ...[...pointers.current.values()][0] } : null; };
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) { setZoom((z) => Math.max(0.25, Math.min(16, z * Math.exp(-e.deltaY / 300)))); return; }
    acc.current += e.deltaY;
    const k = Math.trunc(acc.current / 40);
    if (k) { step(k); acc.current -= k * 40; }
  };

  const loadedCount = loaded.size;
  const toolBtn = (t: Tool, Icon: typeof Hand, label: string) => (
    <button key={t} onClick={() => setTool(t)} aria-pressed={tool === t} title={label}
      className={cx("flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] transition-colors", tool === t ? "bg-white/12 text-white" : "text-white/60 hover:bg-white/8 hover:text-white")}>
      <Icon className="size-4" /><span className="hidden xl:inline">{label}</span>
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-white/8 bg-[#0b0b0d] px-2 py-1.5">
        {toolBtn("wl", SunMedium, "Window")}
        {toolBtn("scroll", MoveVertical, "Scroll")}
        {toolBtn("pan", Hand, "Pan")}
        {toolBtn("zoom", Search, "Zoom")}
        <span className="mx-1 h-5 w-px bg-white/10" />
        {isCT && CT_PRESETS.map((p) => (
          <button key={p.key} onClick={() => setWin({ c: p.c, w: p.w })} title={`${p.label} (W ${p.w} / L ${p.c}) · key ${p.key}`}
            className={cx("h-8 cursor-pointer rounded-lg px-2 text-[12px] transition-colors", win?.c === p.c && win?.w === p.w ? "bg-accent/20 text-accent" : "text-white/60 hover:bg-white/8 hover:text-white")}>
            {p.label}
          </button>
        ))}
        <span className="ml-auto" />
        <button onClick={() => setInvert((v) => !v)} aria-pressed={invert} title="Invert (I)" className={cx("grid size-9 cursor-pointer place-items-center rounded-lg", invert ? "bg-white/12 text-white" : "text-white/60 hover:bg-white/8 hover:text-white")}><Contrast className="size-4" /></button>
        {n > 1 && <button onClick={() => setPlaying((p) => !p)} title="Cine (Space)" className="grid size-9 cursor-pointer place-items-center rounded-lg text-white/60 hover:bg-white/8 hover:text-white">{playing ? <Pause className="size-4" /> : <Play className="size-4" />}</button>}
        <button onClick={reset} title="Reset (R)" className="grid size-9 cursor-pointer place-items-center rounded-lg text-white/60 hover:bg-white/8 hover:text-white"><RotateCcw className="size-4" /></button>
      </div>

      {/* image */}
      <div ref={wrapRef} className="relative min-h-0 flex-1 touch-none select-none bg-black"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} onContextMenu={(e) => e.preventDefault()}
        style={{ cursor: tool === "pan" ? "grab" : tool === "zoom" ? "zoom-in" : tool === "scroll" ? "ns-resize" : "crosshair" }}>
        <canvas ref={canvasRef} className="absolute inset-0" aria-label={`${meta.modality} image ${index + 1} of ${n}`} role="img" />
        {!frame && (failed.has(index) ? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="text-center text-[13px] text-white/70">
              The image server did not return this image.
              <button onClick={() => retry(index)} onPointerDown={(e) => e.stopPropagation()} className="mt-2 block w-full cursor-pointer rounded-lg bg-white/10 px-3 py-1.5 text-white hover:bg-white/15">Try again</button>
            </div>
          </div>
        ) : <div className="absolute inset-0 grid place-items-center"><Loader2 className="size-6 animate-spin text-white/50" /></div>)}
        {/* corner overlays */}
        <div className="num pointer-events-none absolute left-3 top-2.5 text-[11.5px] leading-relaxed text-white/85 [text-shadow:0_1px_2px_#000]">
          <div>{patientName}</div><div className="text-white/60">{study.date} · {study.description ?? meta.study_description ?? ""}</div>
        </div>
        <div className="num pointer-events-none absolute right-8 top-2.5 text-right text-[11.5px] leading-relaxed text-white/85 [text-shadow:0_1px_2px_#000]">
          <div>{meta.modality} · {meta.description ?? "Series"}</div><div className="text-white/60">{meta.document ? "Page" : "Im"} {index + 1} / {n}</div>
        </div>
        <div className="num pointer-events-none absolute bottom-2.5 left-3 text-[11.5px] text-white/80 [text-shadow:0_1px_2px_#000]">
          {isGray && win ? `W ${Math.round(win.w)}  L ${Math.round(win.c)}` : `B ${bc.b.toFixed(2)}  C ${bc.c.toFixed(2)}`}{invert ? " · inv" : ""}
        </div>
        <div className="num pointer-events-none absolute bottom-2.5 right-8 text-right text-[11.5px] text-white/80 [text-shadow:0_1px_2px_#000]">
          {Math.round(zoom * 100)}%{meta.slice_thickness ? ` · ${meta.slice_thickness} mm` : ""}
        </div>
        {/* slice bar */}
        {n > 1 && (
          <div className="absolute inset-y-3 right-2 w-2.5 cursor-pointer rounded-full bg-white/8"
            onPointerDown={(e) => {
              e.stopPropagation();
              const el = e.currentTarget; el.setPointerCapture(e.pointerId);
              const set = (y: number) => { const r = el.getBoundingClientRect(); setIndex(Math.max(0, Math.min(n - 1, Math.round(((y - r.top) / r.height) * (n - 1))))); };
              set(e.clientY);
              el.onpointermove = (ev) => set(ev.clientY);
              el.onpointerup = () => { el.onpointermove = null; };
            }}>
            <div className="absolute inset-x-0 rounded-full bg-white/15" style={{ top: 0, height: `${(loadedCount / n) * 100}%` }} aria-hidden />
            <div className="absolute inset-x-[-2px] h-3 rounded-full bg-accent shadow" style={{ top: `calc(${(index / Math.max(1, n - 1)) * 100}% - 6px)` }} />
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-white/8 bg-[#0b0b0d] px-3 py-1.5 text-[11px] text-white/40">
        Wheel or ↑↓ to scroll · drag to {tool === "wl" ? "window/level" : tool} · right-drag pans · ⌘/Ctrl+wheel zooms{isCT ? " · 1–6 presets" : ""} · Space cine · R reset
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the full-screen viewer */

export function ImageViewer({
  index, patientName, initial, onClose,
}: {
  index: ImagingIndex;
  patientName: string;
  initial: { study: string; series: string };
  onClose: () => void;
}) {
  const [studyUid, setStudyUid] = useState(initial.study);
  const [seriesUid, setSeriesUid] = useState(initial.series);
  const [meta, setMeta] = useState<SeriesMeta | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(() => matchMedia("(min-width: 1100px)").matches);
  const [full, setFull] = useState(false);
  const study = index.studies.find((s) => s.uid === studyUid) ?? index.studies[0];
  const images = useMemo(() => study.series.filter((s) => s.image), [study]);

  useEffect(() => {
    let live = true;
    setMeta(null); setErr(null);
    fetch(`/api/imaging/series/${studyUid}/${seriesUid}`).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
      return r.json();
    }).then((m) => live && setMeta(m)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [studyUid, seriesUid]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const i = images.findIndex((s) => s.uid === seriesUid);
        const next = images[i + (e.key === "ArrowRight" ? 1 : -1)];
        if (next) setSeriesUid(next.uid);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [images, seriesUid, onClose]);

  const toggleFull = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().then(() => setFull(true)).catch(() => {});
    else document.exitFullscreen?.().then(() => setFull(false));
  };
  const reports = study.reports ?? [];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label="Image viewer">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/8 bg-[#0b0b0d] px-3">
        <Layers className="size-4 text-white/50" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{patientName} · {study.description ?? study.modalities.join("/")}</div>
          <div className="num text-[11px] text-white/45">{study.date} · {study.modalities.join(", ")} · {study.series.length} series</div>
        </div>
        <select value={studyUid} onChange={(e) => { const s = index.studies.find((x) => x.uid === e.target.value)!; setStudyUid(s.uid); setSeriesUid(s.series.find((x) => x.image)?.uid ?? s.series[0].uid); }}
          aria-label="Study" className="hidden h-8 max-w-[260px] cursor-pointer rounded-lg border border-white/10 bg-white/5 px-2 text-[12px] md:block">
          {index.studies.map((s) => <option key={s.uid} value={s.uid} className="bg-[#111]">{s.date} · {s.description ?? s.modalities.join("/")}</option>)}
        </select>
        <button onClick={() => setShowReport((v) => !v)} aria-pressed={showReport} className={cx("flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px]", showReport ? "bg-white/12" : "text-white/60 hover:bg-white/8")}>
          <FileText className="size-4" /> Report{reports.length ? <span className="num text-white/50">{reports.length}</span> : null}
        </button>
        <button onClick={toggleFull} title="Full screen" className="hidden size-8 cursor-pointer place-items-center rounded-lg text-white/60 hover:bg-white/8 sm:grid">{full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}</button>
        <button onClick={onClose} aria-label="Close viewer (Esc)" className="grid size-8 cursor-pointer place-items-center rounded-lg text-white/70 hover:bg-white/10"><X className="size-4.5" /></button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* series rail */}
        <nav aria-label="Series" className="scroll-thin order-2 flex shrink-0 gap-2 overflow-x-auto border-t border-white/8 bg-[#0b0b0d] p-2 md:order-1 md:w-[132px] md:flex-col md:overflow-y-auto md:border-r md:border-t-0">
          {images.map((s) => (
            <button key={s.uid} onClick={() => setSeriesUid(s.uid)} aria-current={s.uid === seriesUid ? "true" : undefined}
              className={cx("w-24 shrink-0 cursor-pointer rounded-lg p-1 text-left transition-colors md:w-full", s.uid === seriesUid ? "bg-accent/15 ring-1 ring-accent/50" : "hover:bg-white/5")}>
              <img src={`/api/imaging/thumb/${study.uid}/${s.uid}`} alt="" loading="lazy" className="aspect-square w-full rounded-md bg-[#111] object-cover" />
              <div className="mt-1 truncate text-[11px] text-white/80">{s.description ?? s.modality}</div>
              <div className="num text-[10.5px] text-white/40">{s.modality} · {s.count}</div>
            </button>
          ))}
        </nav>

        {/* viewport */}
        <div className="order-1 min-h-0 min-w-0 flex-1 md:order-2">
          {err ? <div className="grid h-full place-items-center p-6 text-[14px] text-risk">{err}</div>
            : meta ? <Viewport key={meta.series} meta={meta} patientName={patientName} study={study} />
            : <div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin text-white/50" /></div>}
        </div>

        {/* report */}
        {showReport && (
          <aside className="scroll-thin order-3 max-h-[45vh] shrink-0 overflow-y-auto border-t border-white/8 bg-[#0e0e11] p-4 md:max-h-none md:w-[340px] md:border-l md:border-t-0">
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-white/45">Report for this study</div>
            {reports.length ? reports.map((r) => (
              <article key={r.id} className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
                <div className="text-[13px] font-medium">{r.title}</div>
                <div className="num text-[11px] text-white/45">{r.date} · {r.category} · DiagnosticReport/{r.id}</div>
                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-white/85">{r.text}</p>
              </article>
            )) : <p className="mt-2 text-[13px] text-white/55">No report on file for this study date.</p>}
            {index.reports.filter((r) => !reports.some((x) => x.id === r.id)).length > 0 && (
              <details className="mt-5">
                <summary className="cursor-pointer text-[12px] text-white/55 hover:text-white">Other reports for this patient ({index.reports.filter((r) => !reports.some((x) => x.id === r.id)).length})</summary>
                {index.reports.filter((r) => !reports.some((x) => x.id === r.id)).map((r) => (
                  <article key={r.id} className="mt-3 rounded-xl border border-white/8 p-3">
                    <div className="text-[12.5px] font-medium">{r.title}</div>
                    <div className="num text-[11px] text-white/45">{r.date} · {r.category}</div>
                    <p className="mt-1.5 line-clamp-6 whitespace-pre-wrap text-[12.5px] text-white/75">{r.text}</p>
                  </article>
                ))}
              </details>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
