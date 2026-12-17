/** An answer that was filled in for the user and has to be checked: a yellow edge, and under it the reason in a sentence. */
export function ToCheck({ kind, why, children }: { kind: "legal" | "voluntary" | "ai"; why: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-check={kind} className="-mx-3 border-l-4 border-l-amber-500 pr-3 pl-2">
      {children}
      <p className="-mt-1 pb-2.5 text-xs text-amber-800">{why}</p>
    </div>
  );
}
