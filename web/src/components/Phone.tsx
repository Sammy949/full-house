"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { ViewAs } from "./Identity";

/** iPhone 15-class screen in points, drawn at real size and scaled to fit the window. */
const DEVICE = { w: 423, h: 882 };

function useScale() {
  const [scale, setScale] = useState(0.85);
  useEffect(() => {
    const fit = () => setScale(Math.max(0.55, Math.min(0.92, (window.innerHeight - 64) / DEVICE.h)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return scale;
}

function StatusIcons() {
  return (
    <span style={{ display: "flex", gap: 5, alignItems: "center" }} aria-hidden="true">
      <svg width="18" height="11" viewBox="0 0 18 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx="0.8" /><rect x="5" y="5" width="3" height="6" rx="0.8" /><rect x="10" y="2.5" width="3" height="8.5" rx="0.8" /><rect x="15" y="0" width="3" height="11" rx="0.8" /></svg>
      <svg width="27" height="12" viewBox="0 0 27 12" fill="none"><rect x="0.5" y="0.5" width="23" height="11" rx="3.5" stroke="currentColor" opacity="0.4" /><rect x="2" y="2" width="20" height="8" rx="2" fill="currentColor" /><path d="M25 4v4c.8-.3 1.3-1.1 1.3-2S25.8 4.3 25 4Z" fill="currentColor" opacity="0.45" /></svg>
    </span>
  );
}

/**
 * Desktop: a short caption and the "View as" switch beside a live phone running the app.
 * Phones (≤ 860px): the frame and caption dissolve (display: contents / none), so the app runs full screen.
 */
export function PhoneStage({ title, lede, tips, children }: { title: string; lede: string; tips: string[]; children: ReactNode }) {
  const scale = useScale();
  return (
    <div className="stage">
      <aside className="stage-aside">
        <Link href="/" className="brand" aria-label="Full House home">
          <Logo dither />
        </Link>
        <h1>{title}</h1>
        <p className="lede">{lede}</p>
        <ul className="tips">
          {tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <ViewAs />
      </aside>
      <div className="phone" style={{ width: DEVICE.w * scale, height: DEVICE.h * scale }}>
        <div className="phone-device" style={{ transform: `scale(${scale})` }}>
          <span className="phone-button" style={{ left: -3, top: 150, height: 34, borderRadius: "2px 0 0 2px" }} />
          <span className="phone-button" style={{ left: -3, top: 212, height: 64, borderRadius: "2px 0 0 2px" }} />
          <span className="phone-button" style={{ left: -3, top: 290, height: 64, borderRadius: "2px 0 0 2px" }} />
          <span className="phone-button" style={{ right: -3, top: 240, height: 100, borderRadius: "0 2px 2px 0" }} />
          <div className="phone-body">
            <div className="phone-bezel">
              <div className="phone-glass">
                <div className="phone-status" aria-hidden="true">
                  <span>9:41</span>
                  <StatusIcons />
                </div>
                <span className="phone-island" aria-hidden="true" />
                <div className="phone-screen" role="region" aria-label="Full House app">
                  {children}
                </div>
                <span className="phone-home" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
