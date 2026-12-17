export type StopLevel = "all" | "kind" | "job";
export function stopBody(level: StopLevel | string | null | undefined): { ok: false; code: "ai_stopped" | "card_stopped"; scope: StopLevel; kind?: "chat"; message: string; zh: string };
export function stopReason(level: StopLevel | string | null | undefined): string;
