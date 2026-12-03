// Pure helpers for the weekly auto reset (no Deno/Discord imports so they can be unit tested).

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Weekday (0=Sun) and hour (0-23) of `now` in the given IANA time zone. */
export function localParts(now: Date, tz: string): { weekday: number; hour: number } {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", hour: "numeric", hourCycle: "h23" });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return { weekday: DAYS.indexOf(parts.weekday), hour: Number(parts.hour) % 24 };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * True when the board should reset now: it's the scheduled weekday in the board's time zone,
 * the scheduled hour has arrived (a later hour the same day catches up a missed run),
 * and the board hasn't been reset in the last 20 hours (so it fires once per week).
 */
export function isDue(
  now: Date,
  board: { reset_weekday: number | null; reset_hour: number | null; reset_tz: string; last_reset_at: string | null },
): boolean {
  if (board.reset_weekday === null || board.reset_hour === null) return false;
  const { weekday, hour } = localParts(now, board.reset_tz);
  if (weekday !== board.reset_weekday || hour < board.reset_hour) return false;
  if (!board.last_reset_at) return true;
  return now.getTime() - new Date(board.last_reset_at).getTime() > 20 * 3600 * 1000;
}

export function formatHour(h: number): string {
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:00 ${suffix}`;
}
