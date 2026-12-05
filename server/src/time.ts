// Time zone helpers built on Intl, so no date library is needed.

/** Offset of `timeZone` from UTC at instant `utcMs`, in milliseconds. */
function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Convert a wall-clock time like "2026-12-05T22:30" in `timeZone` to a UTC timestamp.
 * Strings that already carry an offset or "Z" are parsed as-is.
 */
export function zonedToUtc(local: string, timeZone: string): number {
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(local)) {
    const t = Date.parse(local);
    if (Number.isNaN(t)) throw new Error(`Unrecognized time: ${local}`);
    return t;
  }
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) throw new Error(`Unrecognized time: ${local}. Use YYYY-MM-DDTHH:MM.`);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  // Two passes handle DST boundaries.
  let utc = guess - tzOffsetMs(guess, timeZone);
  utc = guess - tzOffsetMs(utc, timeZone);
  return utc;
}

export function formatLocal(utcMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "numeric", minute: "2-digit", second: "2-digit",
  }).format(new Date(utcMs));
}

/** e.g. "2026-12-05T22:30" in the zone, the format the agent is asked to use. */
export function localIso(utcMs: number, timeZone: string): string {
  const off = tzOffsetMs(utcMs, timeZone);
  return new Date(utcMs + off).toISOString().slice(0, 16);
}

export function humanDelta(ms: number): string {
  const s = Math.round(ms / 1000);
  if (Math.abs(s) < 90) return `${s}s`;
  const m = Math.round(s / 60);
  if (Math.abs(m) < 90) return `${m} min`;
  return `${(m / 60).toFixed(1)} h`;
}
