// The class names of the design spec (设计规范 v1): buttons, links, fields, chips, tags, boxes, empty states and page
// widths. Pages take them from here instead of writing colours by hand, so one change here changes every page.

/** The keyboard focus: a 2px blue frame, 2px off the edge (blue-600 on white: 5.25:1). */
export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

// Pressing a button moves it down 1px and takes its shadow away, so it feels pressed; with "reduce motion" set in the
// system only the colour changes. Changes take 150ms.
const btnBase = `inline-flex items-center justify-center gap-1.5 rounded-md text-center text-sm font-medium leading-5 transition-[color,background-color,border-color,box-shadow,transform] duration-150 active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0 ${focusRing}`;
const md = "min-h-10 px-4 py-2";
/** in a list row or a box: 32px high on a computer, 40px in a narrow window */
const sm = "min-h-10 px-3 py-1.5 sm:min-h-8 sm:py-1";
// a thin light edge on top and a small blue shadow: the button has some depth; it lifts a little on hover
const primary = "bg-blue-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.16),0_1px_2px_rgb(20_71_230/0.3)] hover:bg-blue-800 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_4px_10px_-3px_rgb(20_71_230/0.45)] active:bg-blue-900 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.2)] disabled:hover:bg-blue-700 disabled:shadow-none";
const secondary = "border border-slate-300 bg-white text-slate-800 shadow-xs hover:border-slate-400 hover:bg-slate-50 hover:shadow-sm active:bg-slate-100 active:shadow-none disabled:hover:border-slate-300 disabled:hover:bg-white disabled:shadow-none";
const danger = "bg-rose-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_1px_2px_rgb(159_18_57/0.3)] hover:bg-rose-800 active:bg-rose-900 active:shadow-none disabled:hover:bg-rose-700 disabled:shadow-none";

/** One primary button per area (a box, a card, a dialog, the title bar); every other button is secondary. */
export const btn = {
  primary: `${btnBase} ${md} ${primary}`,
  secondary: `${btnBase} ${md} ${secondary}`,
  danger: `${btnBase} ${md} ${danger}`,
  primarySm: `${btnBase} ${sm} ${primary}`,
  secondarySm: `${btnBase} ${sm} ${secondary}`,
  /** a small action that can be taken back (Undo, Clear the date, Show all): blue underlined words, no frame */
  text: `rounded-sm text-blue-700 underline underline-offset-2 hover:text-blue-900 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`,
};

/** A link in running text. */
export const link = `rounded-sm text-blue-700 underline underline-offset-2 hover:text-blue-900 ${focusRing}`;

/** A one-line text box or dropdown, 40px high; the label goes above it, never only in the placeholder. Sunk in a little;
 * the keyboard frame has a faint blue glow around it. */
export const field = "block min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-[inset_0_1px_2px_rgb(16_24_40/0.05)] transition-[border-color,box-shadow] duration-150 placeholder:text-slate-500 hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-blue-600 focus-visible:ring-4 focus-visible:ring-blue-600/15 motion-reduce:transition-none disabled:bg-slate-50 disabled:text-slate-500 aria-[invalid=true]:border-rose-600";

/** A filter that can be switched on (aria-pressed): round, with a frame; the one switched on is dark. */
export const chip = `inline-flex min-h-10 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-sm sm:min-h-8 ${focusRing}`;

/** A choice among a few (aria-pressed): the chosen one is a light blue with a blue frame and a ✓, so it does not look like
 * a button to press. The ✓ is drawn by CSS with an empty spoken text: screen readers already hear "pressed". */
const optionOn = "border-blue-600 bg-blue-50 font-medium text-blue-900 ring-1 ring-inset ring-blue-600 before:mr-1 before:content-['✓'_/_'']";
const optionOff = "border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50";
export const option = (on: boolean) => `transition-colors duration-150 motion-reduce:transition-none ${on ? optionOn : optionOff}`;

/** A label that cannot be clicked. */
const tagBase = "inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium";
export const tag = {
  neutral: `${tagBase} bg-slate-100 text-slate-700`,
  info: `${tagBase} bg-blue-50 text-blue-800`,
  good: `${tagBase} bg-emerald-50 text-emerald-800`,
  attention: `${tagBase} bg-amber-50 text-amber-900`,
  bad: `${tagBase} bg-rose-50 text-rose-800`,
  sample: `${tagBase} bg-violet-100 text-violet-800`,
};

/** Message boxes. At most one is open on the first screen (an error box always shows). */
const boxBase = "rounded-lg border p-4 text-sm";
export const box = {
  info: `${boxBase} border-blue-200 bg-blue-50 text-slate-800`,
  attention: `${boxBase} border-amber-300 bg-amber-50 text-amber-950`,
  error: `${boxBase} border-rose-200 bg-rose-50 text-rose-900`,
  success: `${boxBase} border-emerald-200 bg-emerald-50 text-emerald-900`,
  neutral: `${boxBase} border-slate-200 bg-slate-50 text-slate-700`,
};

/** Nothing here yet: a title, one or two sentences, one primary button. */
export const empty = {
  frame: "rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center",
  title: "text-base font-semibold text-slate-900",
  text: "mx-auto mt-1 max-w-xl text-sm leading-6 text-slate-600",
};

/** The two page widths: work pages (lists, forms) and reading pages. Used from batch 2 on (the pages are being changed elsewhere). */
export const page = {
  work: "mx-auto w-full max-w-5xl px-4 py-5 min-[1440px]:max-w-6xl",
  read: "mx-auto w-full max-w-3xl px-4 py-5",
};
