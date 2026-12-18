"use client";
import { useRouter } from "next/navigation";
import { createContext, useContext, useTransition, type ReactNode } from "react";

// Moves within the job library (a search, a filter, the sort, a page): the address changes and the server draws the new list,
// while the old one stays on screen, faded and not clickable after 0.3 s, with "正在读…" in the list head (设计 第 3 节).
// No white page in between. After a move to another page the list head gets the keyboard (Pager asks for it).

type Nav = { go: (href: string, o?: { head?: boolean }) => void; pending: boolean };
const Ctx = createContext<Nav>({ go: () => {}, pending: false });
let wantHead = false;

/** Called by the list when it is drawn: true once after a move that asked for the list head to get the keyboard. */
export function takeHead() {
  const w = wantHead;
  wantHead = false;
  return w;
}

export function LibraryNav({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (href: string, o: { head?: boolean } = {}) => {
    wantHead = !!o.head;
    start(() => router.push(href, { scroll: false }));
  };
  return <Ctx.Provider value={{ go, pending }}>{children}</Ctx.Provider>;
}

export const useLibraryNav = () => useContext(Ctx);

/** The part of the page that waits for the next list: faded after 0.3 s, not clickable, aria-busy. */
export function Waiting({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { pending } = useLibraryNav();
  return (
    <div aria-busy={pending} className={`transition-opacity motion-reduce:transition-none ${pending ? "pointer-events-none opacity-50 delay-300" : ""} ${className}`}>
      {children}
    </div>
  );
}
