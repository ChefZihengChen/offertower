// What a request for an export of the AI log asks for (api/guard/export). Plain functions: a test runs them with plain Node.

export type ExportAsk =
  | { ok: false; error: "bad_format" | "bad_request" | "bad_range" }
  | { ok: true; format: "csv" | "json"; query: { run?: string; since?: string; until?: string; names?: boolean };
      /** as the user said it, written into a partial file */
      range: { run?: string; from?: string; to?: string };
      /** the middle of the file's name: a date or a run number only; undefined: all of the log (the day of the export) */
      name?: string };

/** The start of that day in this computer's time (`plus` days later); null when it is not a day of the calendar. */
function day(s: unknown, plus = 0): Date | null {
  const m = typeof s === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(y, mo - 1, d);
  if (y < 2000 || real.getFullYear() !== y || real.getMonth() !== mo - 1 || real.getDate() !== d) return null;
  return new Date(y, mo - 1, d + plus);
}

export function parseExport(body: unknown): ExportAsk {
  const no = (error: "bad_format" | "bad_request" | "bad_range") => ({ ok: false as const, error });
  if (!body || typeof body !== "object" || Array.isArray(body)) return no("bad_request");
  const b = body as Record<string, unknown>;
  if (b.format !== "csv" && b.format !== "json") return no("bad_format");
  if (Object.keys(b).some((k) => !["format", "run", "from", "to", "names"].includes(k))) return no("bad_request");
  const has = (k: string) => Object.prototype.hasOwnProperty.call(b, k);
  if (has("names") && typeof b.names !== "boolean") return no("bad_request");
  const names = b.names === true;
  if (has("run")) {
    if (typeof b.run !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(b.run) || has("from") || has("to")) return no("bad_request");
    return { ok: true, format: b.format, query: { run: b.run, names }, range: { run: b.run }, name: `run-${b.run}` };
  }
  const from = has("from") ? day(b.from) : null, to = has("to") ? day(b.to, 1) : null;
  if ((has("from") && !from) || (has("to") && !to)) return no("bad_request");
  if (from && to && from >= to) return no("bad_range");
  const range = { ...(from ? { from: b.from as string } : {}), ...(to ? { to: b.to as string } : {}) };
  return { ok: true, format: b.format, query: { names, ...(from ? { since: from.toISOString() } : {}), ...(to ? { until: to.toISOString() } : {}) }, range,
    ...(from || to ? { name: `${(b.from as string) ?? "start"}_${(b.to as string) ?? "today"}` } : {}) };
}
