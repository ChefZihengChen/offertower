/** The first of the answers counted in "有 N 条答案要先看一眼" (app/apply/LookTag.tsx), which leads to it by this id. */
export const LOOK_FIRST = "look-first";

/** An answer that was filled in for the user and has to be checked: a yellow edge, and under it the reason in a sentence. */
export function ToCheck({ kind, why, id, children }: { kind: "legal" | "voluntary" | "ai"; why: React.ReactNode; id?: string; children: React.ReactNode }) {
  return (
    <div id={id} data-check={kind} className="-mx-3 scroll-mt-16 border-l-4 border-l-amber-500 pr-3 pl-2">
      {children}
      <p className="-mt-1 pb-2.5 text-xs text-amber-800">{why}</p>
    </div>
  );
}
