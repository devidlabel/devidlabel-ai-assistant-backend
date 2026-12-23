/** Working time in Italy: carriers and warehouse do not move parcels on weekends and public holidays. */
const FIXED_HOLIDAYS = new Set(["01-01", "01-06", "04-25", "05-01", "06-02", "08-15", "11-01", "12-08", "12-25", "12-26"]);
const EASTER_MONDAYS = new Set(["2026-04-06", "2027-03-29", "2028-04-17"]);
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });

export function isWorkingDay(ms: number): boolean {
  const parts = Object.fromEntries(day.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  return !FIXED_HOLIDAYS.has(`${parts.month}-${parts.day}`) && !EASTER_MONDAYS.has(`${parts.year}-${parts.month}-${parts.day}`);
}

/** Hours between two moments, counting only working days (24 hours each). Good to the hour, which is all a warning needs. */
export function workingHours(from: number, to: number): number {
  const HOUR = 3_600_000;
  if (!(to > from)) return 0;
  let hours = 0;
  for (let t = from; t < to && hours < 24 * 400; t += HOUR) if (isWorkingDay(t)) hours += Math.min(HOUR, to - t) / HOUR;
  return Math.round(hours * 10) / 10;
}
