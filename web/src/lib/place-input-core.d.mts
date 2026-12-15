export type PlaceRead = { kind: "any" | "state" | "remote" | "region" | "city" | "none"; value: string; alias?: boolean; state?: string };
export function placeParam(value: string): string;
export function placeQuery(value: string): string;
export function readPlaceText(raw: unknown): PlaceRead;
