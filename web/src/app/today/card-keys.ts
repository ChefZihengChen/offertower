// The keys of the swipe deck on Today: right = want, left = skip, z or Backspace = undo. None of them while any dialog is open
// (the daily pop-up, the first-use notice, the "one more?" question): a key pressed there must never decide on the card behind
// it. Imports nothing, so a plain Node test can load it.

/** Is any dialog of the app on the screen? */
export const dialogOpen = (doc: Pick<Document, "querySelector"> = document) => !!doc.querySelector('[role="dialog"]');

export function cardKey(e: { key: string; target: unknown }, canUndo: boolean, doc?: Pick<Document, "querySelector">): "want" | "skip" | "undo" | null {
  if (dialogOpen(doc)) return null;
  if ((e.target as Element | null)?.closest?.("input,textarea,select")) return null;
  if (e.key === "ArrowRight") return "want";
  if (e.key === "ArrowLeft") return "skip";
  return (e.key === "z" || e.key === "Backspace") && canUndo ? "undo" : null;
}
