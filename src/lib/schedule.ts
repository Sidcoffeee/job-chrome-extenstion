/** Next local occurrence of "HH:MM" strictly after `now`. */
export function nextRunAt(now: number, hhmm: string): number {
  const [h, m] = (/^(\d{1,2}):(\d{2})$/.exec(hhmm)?.slice(1) ?? ['8', '30']).map(Number);
  const d = new Date(now);
  d.setHours(h!, m!, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export const CATCH_UP_AFTER_MS = 24 * 3600_000;

/** Startup catch-up: run if nothing finished in the last 24h. */
export function needsCatchUp(now: number, lastFinishedAt: number | undefined): boolean {
  return lastFinishedAt == null || now - lastFinishedAt > CATCH_UP_AFTER_MS;
}
