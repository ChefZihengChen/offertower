"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** "Start applying": opens the first ready job. The page behind it takes a moment, so the button shows it is working. */
export function StartQueue({ id, label }: { id: number; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <p className="mt-3">
      <button type="button" data-start-queue disabled={pending} onClick={() => start(() => router.push(`/apply/${id}?q=1`))}
        className="inline-block rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60">
        {pending ? "…" : label}
      </button>
    </p>
  );
}
