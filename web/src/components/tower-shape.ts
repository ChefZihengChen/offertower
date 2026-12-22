// The outline of 中国尊 (CITIC Tower, Beijing), drawn by us for the logo, the tab icon and the drawing in the right margin.
// No photo is used: the widths come from KPF's published sizes (base 78 m, waist 54 m, top 69 m, 528 m tall) and were
// checked row by row against a photo. The narrowest point is at about 7/10 of the height; the top tenth opens like the lip
// of a vase; the roof line sags a little in the middle.

/** [share of the height from the ground, width as a share of the base width] */
const PROFILE: [number, number][] = [
  [0, 1], [0.15, 0.925], [0.3, 0.85], [0.45, 0.78], [0.58, 0.725], [0.73, 0.695], [0.85, 0.718], [0.92, 0.775], [0.96, 0.835], [1, 0.89],
];

// a smooth curve through the points (Catmull-Rom), read back as width at a height
const SAMPLES: [number, number][] = (() => {
  const p = [PROFILE[0], ...PROFILE, PROFILE[PROFILE.length - 1]];
  const out: [number, number][] = [];
  for (let i = 1; i < p.length - 2; i++) {
    for (let k = 0; k < 40; k++) {
      const s = k / 40;
      const [a, b, c, d] = [p[i - 1], p[i], p[i + 1], p[i + 2]];
      const f = (j: 0 | 1) => 0.5 * (2 * b[j] + (-a[j] + c[j]) * s + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * s * s + (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * s * s * s);
      out.push([f(0), f(1)]);
    }
  }
  out.push(PROFILE[PROFILE.length - 1]);
  return out;
})();

function width(t: number): number {
  let best = SAMPLES[0];
  for (const q of SAMPLES) if (Math.abs(q[0] - t) < Math.abs(best[0] - t)) best = q;
  return best[1];
}

const n = (x: number) => +x.toFixed(2);

export type TowerBox = { cx: number; top: number; ground: number; halfBase: number; dip: number; steps?: number };

/** The tower's outline and its lines, as SVG path data, fitted to a box. */
export function towerPaths({ cx, top, ground, halfBase, dip, steps = 50 }: TowerBox) {
  const y = (t: number) => ground - (ground - top) * t;
  const ts = Array.from({ length: steps + 1 }, (_, i) => i / steps);
  const halfTop = halfBase * width(1);
  const left = ts.map((t) => `${n(cx - halfBase * width(t))} ${n(y(t))}`);
  const right = ts.map((t) => `${n(cx + halfBase * width(t))} ${n(y(t))}`).reverse();
  // the roof: a shallow curve, lower in the middle
  const outline = `M${left.join("L")}Q${cx} ${n(top + dip * 2)} ${n(cx + halfTop)} ${n(top)}L${right.join("L")}Z`;
  /** a vertical line on the face, at f (-1 left edge … 1 right edge), following the outline up to the roof */
  const rib = (f: number) => {
    const end = top + dip * (1 - f * f);
    const pts = ts.filter((t) => y(t) >= end).map((t) => `${n(cx + f * halfBase * width(t))} ${n(y(t))}`);
    return `M${pts.join("L")}L${n(cx + f * halfTop)} ${n(end)}`;
  };
  /** a horizontal line across the face at a share of the height (the tower's plant floors show as bands) */
  const band = (t: number) => `M${n(cx - halfBase * width(t))} ${n(y(t))}H${n(cx + halfBase * width(t))}`;
  return { outline, rib, band };
}
