import { isDue, localParts, formatHour, isValidTimeZone } from "../supabase/functions/scoreboard-bot/schedule.ts";
import assert from "node:assert/strict";

const tz = "America/New_York";
const board = (last: string | null) => ({ reset_weekday: 0, reset_hour: 23, reset_tz: tz, last_reset_at: last });

// Sunday Dec 6 2026, 23:05 EST = Mon Dec 7 04:05 UTC
const sunNight = new Date("2026-12-07T04:05:00Z");
assert.deepEqual(localParts(sunNight, tz), { weekday: 0, hour: 23 });
assert.equal(isDue(sunNight, board(null)), true);
assert.equal(isDue(sunNight, board("2026-11-30T04:05:00Z")), true); // last week's reset
assert.equal(isDue(sunNight, board("2026-12-07T04:05:00Z")), false); // already reset this run
assert.equal(isDue(new Date("2026-12-07T03:05:00Z"), board(null)), false); // Sun 22:05, too early
assert.equal(isDue(new Date("2026-12-07T05:05:00Z"), board(null)), false); // Monday already
assert.equal(isDue(sunNight, { ...board(null), reset_weekday: null }), false);
// DST summer: Sunday Jul 12 2026 23:05 EDT = Mon 03:05 UTC
assert.equal(isDue(new Date("2026-07-13T03:05:00Z"), board(null)), true);
// midnight hour edge
assert.deepEqual(localParts(new Date("2026-12-07T05:30:00Z"), tz), { weekday: 1, hour: 0 });
assert.equal(formatHour(0), "12:00 AM");
assert.equal(formatHour(23), "11:00 PM");
assert.equal(isValidTimeZone("America/Chicago"), true);
assert.equal(isValidTimeZone("Mars/Base"), false);
console.log("schedule tests passed");
