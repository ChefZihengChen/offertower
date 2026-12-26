// What the onboarding page's own AI is doing right now for this user (lib/setup-run.ts), for whoever must not do the same thing at the same time
// (the user's AI in a chat asks `doctor`: lib/agent.ts). Apart from setup-run.ts because that file calls agent.ts. In memory only.
export type Busy = { job: "read" | "questions" | "digest" | "base"; target?: string; since: number };
const g = globalThis as unknown as { __ojSetupBusy?: Map<string, Busy> };
export const setupBusy = (g.__ojSetupBusy ??= new Map());
