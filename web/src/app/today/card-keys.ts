// The keys of the swipe deck on Today: right = keep the job (it is saved; "want" is the older name of that), left = skip, t = tailor
// materials for it, z or Backspace = undo. None of them while any dialog is open (the daily pop-up, the first-use notice, the "one
// more?" question): a key pressed there must never decide on the card behind it. Nor with Ctrl, Cmd or Alt held: those are the
// browser's own (Cmd+T, Ctrl+Z). Imports nothing, so a plain Node test can load it.

/** Is any dialog of the app on the screen? */
export const dialogOpen = (doc: Pick<Document, "querySelector"> = document) => !!doc.querySelector('[role="dialog"]');

export function cardKey(e: { key: string; target: unknown; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, canUndo: boolean, doc?: Pick<Document, "querySelector">): "want" | "skip" | "tailor" | "undo" | null {
  if (dialogOpen(doc)) return null;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if ((e.target as Element | null)?.closest?.("input,textarea,select")) return null;
  if (e.key === "ArrowRight") return "want";
  if (e.key === "ArrowLeft") return "skip";
  if (e.key === "t" || e.key === "T") return "tailor";
  return (e.key === "z" || e.key === "Z" || e.key === "Backspace") && canUndo ? "undo" : null;
}
