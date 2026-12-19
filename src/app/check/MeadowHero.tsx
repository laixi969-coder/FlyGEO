"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import styles from "./check.module.css";

export function MeadowHero() {
  const backdrop = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [motion, setMotion] = useState(false);
  const [ready, setReady] = useState(false);
  const scene = useRef<ReturnType<typeof import("./meadowScene").createMeadowScene> | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce), (max-width: 680px)");
    const preference = () => setMotion(!reduced.matches);
    let inView = false;
    const visibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      visibility();
    });
    preference();
    observer.observe(backdrop.current!);
    document.addEventListener("visibilitychange", visibility);
    reduced.addEventListener("change", preference);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      reduced.removeEventListener("change", preference);
    };
  }, []);

  useEffect(() => {
    if (!motion) return;
    const host = backdrop.current!;
    const aperture = poster.current!;
    const meadow = new Image();
    meadow.src = "/images/flygeo-meadow.webp";
    let disposed = false;
    const lost = () => setReady(false);
    Promise.all([import("./meadowScene"), aperture.decode(), meadow.decode()])
      .then(([{ createMeadowScene }]) => {
        if (disposed) return;
        scene.current = createMeadowScene(host, aperture, meadow, progress.current!, lost);
        setReady(true);
      })
      .catch(lost); // A failed decode, dynamic import or WebGL context leaves the poster visible.
    return () => {
      disposed = true;
      scene.current?.dispose();
      scene.current = null;
      setReady(false);
    };
  }, [motion]);

  useEffect(() => {
    scene.current?.play(ready && visible && !paused);
  }, [ready, visible, paused]);

  return (
    <>
      <div ref={backdrop} className={styles.heroBackdrop} data-ready={ready} aria-hidden="true">
        <img ref={poster} src="/images/flygeo-aperture.webp" alt="" fetchPriority="high" />
      </div>
      <button
        type="button"
        className={styles.motionControl}
        hidden={!ready}
        aria-label={paused ? "播放背景动画" : "暂停背景动画"}
        onClick={() => setPaused((value) => !value)}
      >
        <span className={styles.motionIcon}>
          {paused ? <Play fill="currentColor" size={15} /> : <Pause fill="currentColor" size={15} />}
        </span>
        <span className={styles.motionTrack}>
          <span ref={progress} />
        </span>
      </button>
    </>
  );
}
