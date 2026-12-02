import { ArrowRight, ExternalLink, Play, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { rememberWalkthrough } from "./walkthrough-state";

const POSTER = "/demo/protocoliq-poster-v1.png";
const VIDEO = "/demo/protocoliq-demo-v3.mp4";
const DOWNLOAD = VIDEO;

export function WalkthroughPreview({ onWatch }: { onWatch: () => void }) {
  return <section aria-labelledby="demo-preview-title" className="grid gap-5 border-y-2 border-ink py-6 sm:grid-cols-[1fr_1.2fr] sm:items-center sm:gap-8">
    <div>
      <h2 id="demo-preview-title" className="text-title font-extrabold tracking-[-0.02em]">See ProtocolIQ in action</h2>
      <p className="mt-2 max-w-[54ch] text-ui text-ink-2">Follow a high-risk CT order from the clinical question to source evidence, radiologist approval and scanner setup.</p>
      <Button variant="primary" size="lg" className="mt-4" icon={<Play className="size-4" aria-hidden />} onClick={onWatch}>Watch the walkthrough <span className="font-normal">2:46</span></Button>
      <p className="mt-2 text-meta text-mute">Narrated demo · captions included · replay any time</p>
    </div>
    <button onClick={onWatch} aria-label="Play the ProtocolIQ walkthrough, 2 minutes 46 seconds" className="group relative block w-full cursor-pointer overflow-hidden rounded-box bg-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-guest">
      <img src={POSTER} alt="ProtocolIQ showing a high-risk contrast order and its source evidence" width="1280" height="720" loading="lazy" className="aspect-video w-full object-cover" />
      <span className="absolute bottom-3 right-3 inline-flex items-center gap-2 rounded-ctl bg-guest px-3 py-2 text-ui font-semibold text-white group-hover:bg-guest-strong"><Play className="size-4" aria-hidden />Play demo</span>
    </button>
  </section>;
}

/** Native dialog supplies focus containment, Escape handling and an inert background. */
export function WalkthroughDialog({ welcome, onClose }: { welcome: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const startupFrame = useRef(false);
  const [muted, setMuted] = useState(welcome);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState(false);
  const [ended, setEnded] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  useEffect(() => {
    const modal = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    if (modal && !modal.open) modal.showModal();
    // A video mounted inside a still-hidden dialog can start audio before iOS
    // creates its visible video layer. Mount it only after the open dialog paints.
    let contentFrame = 0;
    const frame = requestAnimationFrame(() => { contentFrame = requestAnimationFrame(() => setPlayerVisible(true)); });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(contentFrame); modal?.close(); if (previous?.isConnected) previous.focus(); };
  }, [welcome]);
  useEffect(() => {
    const video = player.current;
    if (!playerVisible || !video) return;
    let alive = true;
    video.defaultMuted = welcome; video.muted = welcome;
    const play = () => { if (alive) video.play().catch(() => { if (alive) setBlocked(true); }); };
    const firstFrame = () => {
      // Explicitly present a decoded frame before starting the clock. This also
      // avoids WebKit's audio-only start that otherwise recovers only after a seek.
      if (video.currentTime < 0.02) {
        video.addEventListener("seeked", play, { once: true });
        video.currentTime = 0.04;
      } else play();
    };
    if (video.readyState >= 2) firstFrame();
    else video.addEventListener("loadeddata", firstFrame, { once: true });
    return () => { alive = false; video.removeEventListener("loadeddata", firstFrame); video.removeEventListener("seeked", play); video.pause(); };
  }, [playerVisible, welcome]);
  const playWithSound = () => {
    const video = player.current;
    if (!video) return;
    if (error) { startupFrame.current = false; setError(false); video.load(); }
    // Autoplay starts muted; the explicit gesture restarts the narration so no opening words are missed.
    if (welcome && muted && video.readyState >= 1) video.currentTime = 0.04;
    if (video.volume === 0) video.volume = 1;
    video.muted = false; setMuted(false);
    video.play().catch(() => setBlocked(true));
  };
  return <dialog ref={dialog} aria-labelledby="walkthrough-title" aria-describedby="walkthrough-description"
    className="walkthrough-dialog guest m-auto max-h-[calc(100dvh-24px)] w-[min(960px,calc(100vw-24px))] overflow-y-auto rounded-box bg-sheet p-0 text-ink shadow-pop"
    onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div>
      <header className="flex items-start justify-between gap-3 border-b border-rule px-4 py-4 sm:px-6">
        <div><h2 id="walkthrough-title" className="text-title font-extrabold tracking-[-0.02em]">{welcome ? "Welcome to ProtocolIQ" : "The ProtocolIQ walkthrough"}</h2>
          <p id="walkthrough-description" className="mt-1 max-w-[66ch] text-ui text-ink-2">The order, the evidence and the scanner setup — in 2 minutes 46 seconds.</p></div>
        <button autoFocus onClick={onClose} aria-label="Close walkthrough" title="Close walkthrough" className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-ctl px-3 text-ui font-semibold text-ink-2 hover:bg-hover">{welcome && "Skip"}<X className="size-5" aria-hidden /></button>
      </header>
      <div className="relative bg-ink">
        {playerVisible ? <video ref={player} src={VIDEO} poster={POSTER} controls playsInline muted={muted} preload="auto" aria-label="ProtocolIQ narrated product walkthrough, with captions included in the video" className="block aspect-video max-h-[max(160px,calc(100dvh-260px))] w-full object-contain"
          onLoadedData={() => setError(false)} onCanPlay={() => setError(false)}
          onPlaying={(e) => {
            if (!startupFrame.current) {
              startupFrame.current = true;
              if (e.currentTarget.currentTime < 0.25) e.currentTarget.currentTime += 0.04;
            }
          }}
          onPlay={() => { setError(false); setBlocked(false); setEnded(false); }} onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onError={(e) => { if (e.target === e.currentTarget && e.currentTarget.error && e.currentTarget.error.code !== 1) setError(true); }} onEnded={() => { setEnded(true); rememberWalkthrough(); }}>
          Your browser cannot play this video. <a href={DOWNLOAD}>Download the walkthrough</a>.
        </video> : <img src={POSTER} alt="ProtocolIQ walkthrough" className="aspect-video w-full object-contain" />}
        {error && <div role="alert" className="flex flex-col items-center justify-center gap-3 bg-ink px-6 py-4 text-center text-white">
          <p className="text-ui">Tap play to try again, or watch in your browser’s video player.</p>
          <Button variant="outline" onClick={playWithSound}>Try the video again</Button>
          <a href={DOWNLOAD} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ui underline underline-offset-4">Open the video <ExternalLink className="size-3.5" aria-hidden /></a>
        </div>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3 sm:px-6">
        <p role="status" className="text-meta text-mute">{error ? "The demo is ready even if the video is unavailable." : ended ? "Ready to try it? Explore the guided examples." : blocked ? "Press play to start the walkthrough." : muted ? "Captions included. Watch with sound for the narration." : "Narration and captions · pause or skip whenever you like."}</p>
        {!error && (muted || blocked) && <Button size="sm" icon={<Volume2 className="size-4" aria-hidden />} onClick={playWithSound}>Watch with sound</Button>}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div><p className="text-ui font-semibold">Synthetic patients. The radiologist makes the decision.</p><p className="mt-1 text-meta text-mute">Watch again from Overview.</p></div>
        <Button variant="primary" size="lg" onClick={onClose} icon={<ArrowRight className="size-4" aria-hidden />}>{ended ? "Explore the demo" : welcome ? "Skip and explore" : "Back to the demo"}</Button>
      </footer>
    </div>
  </dialog>;
}
