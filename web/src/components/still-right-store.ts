import { useEffect, useSyncExternalStore } from "react";

// What the buttons 【这句还对】 and 【撤销】 of a page know of each other and of the boxes beside them. The same line has a button in the list of
// what to check and one in the editor. Kept until the page is loaded again.
//   typed: lines whose box holds words that are not saved. kept: marks pressed here, so that they can be taken back. refused: what the
//   last press on a line came to, when it was not kept.
export type Refusal = "changed" | "failed";
type State = { typed: ReadonlySet<string>; kept: ReadonlySet<string>; refused: ReadonlyMap<string, Refusal> };
const START: State = { typed: new Set(), kept: new Set(), refused: new Map() };
let state = START;
const readers = new Set<() => void>();
const subscribe = (f: () => void) => { readers.add(f); return () => { readers.delete(f); }; };
const put = (next: Partial<State>) => { state = { ...state, ...next }; readers.forEach((f) => f()); };

export const useStillRight = () => useSyncExternalStore(subscribe, () => state, () => START);
/** Which line a mark is of (lib/types.ts Issue confirm: "<line>:<mark>"), on the page its address stands for. */
export const lineOf = (mark: string) => mark.slice(0, mark.lastIndexOf(":"));
export const at = (url: string, what: string) => `${url}|${what}`;

export function pressed(url: string, mark: string, came: Refusal | "kept" | null) {
  const refused = new Map(state.refused), line = at(url, lineOf(mark));
  if (came === "changed" || came === "failed") refused.set(line, came); else refused.delete(line);
  put({ refused, ...(came === "kept" ? { kept: new Set(state.kept).add(at(url, mark)) } : {}) });
}

/** Tells the buttons which of these lines have unsaved words in their box. lines: joined by line breaks. */
export function useTyped(url: string | undefined, lines: string) {
  useEffect(() => {
    if (!url || !lines) return;
    const mine = lines.split("\n").map((x) => at(url, x));
    put({ typed: new Set([...state.typed, ...mine]) });
    return () => put({ typed: new Set([...state.typed].filter((x) => !mine.includes(x))) });
  }, [url, lines]);
}
