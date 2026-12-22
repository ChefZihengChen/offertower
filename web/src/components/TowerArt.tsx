import { towerPaths } from "./tower-shape";

// A quiet line drawing of 中国尊 in the empty right margin of every page, at its true proportions. Only in windows 1200px
// and wider (where the margin is empty), never printed, behind everything (z-index below the page), skipped by screen readers and the mouse.

const T = towerPaths({ cx: 60, top: 14, ground: 404, halfBase: 27, dip: 2.2, steps: 100 });
const RIBS = Array.from({ length: 13 }, (_, i) => T.rib(-1 + (2 * (i + 1)) / 14)).join("");
const BANDS = [0.115, 0.235, 0.35, 0.46, 0.565, 0.665, 0.76, 0.85, 0.94].map(T.band).join("");

export function TowerArt() {
  return (
    <div aria-hidden className="pointer-events-none fixed bottom-7 -z-10 hidden h-[min(56vh,420px)] w-[62px] text-slate-400/70 min-[1200px]:block print:hidden"
      style={{ right: "max(16px, calc((100vw - 64rem) / 4 - 31px))" }}>
      <svg viewBox="0 0 120 420" className="h-full w-full" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        <path d={T.outline} strokeWidth="1.3" />
        <path d={RIBS} strokeWidth=".45" opacity=".5" />
        <path d={BANDS} strokeWidth=".7" opacity=".65" />
        <path d="M6 404H114" strokeWidth=".9" opacity=".45" />
      </svg>
    </div>
  );
}
