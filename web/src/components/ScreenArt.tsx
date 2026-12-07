"use client";

import { useEffect, useRef, useState } from "react";
import * as plasma from "@/lib/art/plasma.js";

const COLS = 64;
/**
 * Fades in over the first 32px (no hard edge under the phone frame's status bar), then out by 66% of the height,
 * in step with `.home-empty`'s gradient.
 */
const FADE = "linear-gradient(180deg, transparent 0, #000 32px, #000 22%, transparent 66%)";

/**
 * Background art for the home screen before anyone is chosen: ascii.rest's plasma, drawn at the screen's own shape
 * (it draws to whatever cols × rows its meta says), in brass, fading out down the screen. One still frame under
 * reduced motion. Decoration only, behind everything (it needs a parent with `isolation: isolate`).
 */
export function ScreenArt() {
  const box = useRef<HTMLDivElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  // Layout size, not getBoundingClientRect: on desktop the phone is scaled with a transform.
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    const measure = () => setSize((s) => (s && s.w === host.clientWidth && s.h === host.clientHeight ? s : { w: host.clientWidth, h: host.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = pre.current;
    if (!el || !size || !size.w || !size.h) return;
    const px = size.w / (COLS * 0.6); // Geist Mono advances 0.6em a character
    el.style.fontSize = `${px}px`;
    plasma.meta.cols = COLS;
    plasma.meta.rows = Math.ceil(size.h / (px * 1.15));
    const frame = plasma.default();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = frame(0);
      return;
    }
    let id = 0;
    let last = -Infinity;
    const start = performance.now();
    const tick = (now: number) => {
      if (now - last >= 1000 / plasma.meta.fps) {
        last = now;
        el.textContent = frame((now - start) / 1000);
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [size]);

  return (
    <div ref={box} className="screen-art" aria-hidden="true">
      <pre ref={pre} style={{ maskImage: FADE, WebkitMaskImage: FADE }} />
    </div>
  );
}
