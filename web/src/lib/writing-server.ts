import "server-only";
import { q, tx } from "./db";
import { writingStore } from "./writing";

/** The user's writing lists on this computer's database (lib/writing.ts holds the rules of them). */
export const writing = writingStore({ q, tx });
