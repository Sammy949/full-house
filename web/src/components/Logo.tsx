import { useId } from "react";

/** The Full House mark (supplied by the user, 2026-12-05), 38 × 48. */
const MARK = "m14.25 5c0 7.8701-6.37994 14.25-14.25 14.25v9.5h14.25v14.25h9.5c0-7.8701 6.3799-14.25 14.25-14.25v-9.5h-14.25v-14.25z";

/** 4×4 ordered-dither (Bayer) thresholds, 0..15. */
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const CELL = 1.25; // dither pixel, in mark units

/**
 * Light pixels of a highlight that falls off from the top-left corner, thresholded through the Bayer matrix:
 * a sheen made of pixels instead of a smooth gradient. Deterministic, so server and client render the same.
 */
const SHEEN: [number, number][] = (() => {
  const cells: [number, number][] = [];
  for (let j = 0; j * CELL < 48; j++) {
    for (let i = 0; i * CELL < 38; i++) {
      const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL;
      const d = Math.hypot(x - 4, y - 6) / 44; // 0 at the light, ~1 at the far corner
      const level = Math.max(0, 1 - d * 1.35); // how much highlight here
      if (level * 16 > BAYER[j % 4][i % 4] + 0.5) cells.push([i * CELL, j * CELL]);
    }
  }
  return cells;
})();

/** The mark. `dither` adds the pixel sheen (use it at 28px and up; at small sizes it turns to noise). */
export function LogoMark({ size = 28, dither = false, title }: { size?: number; dither?: boolean; title?: string }) {
  const id = `fh-mark-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg width={(size * 38) / 48} height={size} viewBox="0 0 38 48" fill="none" role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <path d={MARK} fill="var(--brass)" />
      {dither && (
        <>
          <clipPath id={id}>
            <path d={MARK} />
          </clipPath>
          <g clipPath={`url(#${id})`} fill="#f6e4c2" shapeRendering="crispEdges">
            {SHEEN.map(([x, y]) => (
              <rect key={`${x}-${y}`} x={x} y={y} width={CELL} height={CELL} />
            ))}
          </g>
        </>
      )}
    </svg>
  );
}

export function Logo({ dither = false }: { dither?: boolean }) {
  return (
    <span className="brand">
      <LogoMark size={26} dither={dither} />
      Full House
    </span>
  );
}
