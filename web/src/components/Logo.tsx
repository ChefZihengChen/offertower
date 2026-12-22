import { towerPaths } from "./tower-shape";

// The logo: 中国尊 (the "offer tower" of Beijing) in white on the blue of the primary button. One place, so it can be
// swapped. The tab icon (app/icon.svg, app/favicon.ico) is a simpler drawing of the same outline: no fine lines at 16px.

const BLUE = "#1447e6";
const T = towerPaths({ cx: 32, top: 6.5, ground: 57.5, halfBase: 6.4, dip: 0.75 });
const RIBS = [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map(T.rib).join("");
const BANDS = [0.13, 0.26, 0.39, 0.52, 0.65, 0.78, 0.9].map(T.band).join("");

/** The mark alone, decorative (the words "Open JobHunt" beside it name the link). */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false" className="shrink-0">
      <defs>
        <clipPath id="oj-logo-tile"><rect width="64" height="64" rx="14.5" /></clipPath>
        <clipPath id="oj-logo-body"><path d={T.outline} /></clipPath>
        {/* light from the left: the left face white, the right face a pale blue, a soft edge between them */}
        <linearGradient id="oj-logo-light" x1="25.6" x2="38.4" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f4f7ff" />
          <stop offset=".3" stopColor="#fff" />
          <stop offset=".5" stopColor="#fff" />
          <stop offset=".56" stopColor="#d3defe" />
          <stop offset="1" stopColor="#bccdfb" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14.5" fill={BLUE} />
      <g clipPath="url(#oj-logo-tile)">
        <path d="M17 57.5H47" stroke="#fff" strokeWidth=".6" strokeLinecap="round" opacity=".38" />
        <path d={T.outline} fill="url(#oj-logo-light)" />
        <g clipPath="url(#oj-logo-body)" fill="none" stroke={BLUE}>
          <path d={RIBS} strokeWidth=".24" opacity=".17" />
          <path d={BANDS} strokeWidth=".28" opacity=".08" />
          <path d={T.band(0.965)} strokeWidth=".4" opacity=".28" />
        </g>
      </g>
    </svg>
  );
}
