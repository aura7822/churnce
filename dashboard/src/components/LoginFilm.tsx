import { useEffect, useRef, useState } from "react";
import { FILM_CHAPTERS, FILM_TOTAL_DURATION, getChapterAtTime } from "../data/churnceStoryboard";
import { IconPause, IconPlay, IconSoundOff, IconSoundOn } from "./icons";

/** The product film shown beside the sign-in form. Captions are burnt into the video, so it is readable muted. */
export function LoginFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  // Autoplay muted, unless the visitor asked their system for reduced motion.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce) ref.current?.play().catch(() => undefined);
  }, []);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.ended) { v.currentTime = 0; }
    if (v.paused) v.play().catch(() => undefined); else v.pause();
  };
  const jump = (t: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t + 0.7; // lands after the wipe so the chapter headline is already on screen
    v.play().catch(() => undefined);
  };
  const current = getChapterAtTime(time);

  return (
    <figure className="film" aria-label="Churnce product film">
      <div className="film-screen">
        <video
          ref={ref}
          src="/churnce-film.mp4"
          poster="/churnce-poster.jpg"
          muted={muted}
          playsInline
          preload="metadata"
          onPlay={() => { setPlaying(true); }}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); }}
          onError={() => setFailed(true)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          aria-label={`${FILM_TOTAL_DURATION}-second product film with on-screen captions`}
        />
        {failed && <div className="film-fail">The film could not be loaded. You can still sign in.</div>}
      </div>
      <div className="film-bar" role="group" aria-label="Film controls">
        <button type="button" className="film-btn" onClick={toggle} aria-label={playing ? "Pause film" : "Play film"}>{playing ? <IconPause /> : <IconPlay />}</button>
        <button type="button" className="film-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Turn sound on" : "Turn sound off"} aria-pressed={!muted}>{muted ? <IconSoundOff /> : <IconSoundOn />}</button>
        <nav className="film-chapters" aria-label="Film chapters">
          {FILM_CHAPTERS.map((c) => (
            <button key={c.id} type="button" onClick={() => jump(c.start)} aria-current={c.id === current.id ? "step" : undefined} title={c.headline}>
              <i aria-hidden="true"><u style={{ transform: `scaleX(${Math.max(0, Math.min(1, (time - c.start) / (c.end - c.start)))})` }} /></i>
              <span>{c.nav}</span>
            </button>
          ))}
        </nav>
      </div>
    </figure>
  );
}
