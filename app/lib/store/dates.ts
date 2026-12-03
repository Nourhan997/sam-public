import fs from "node:fs";
import path from "node:path";
import { DOCS_DIR } from "../sam/paths.ts";
import { STORE_TIME_ZONE } from "../sam/config.ts";
import { CUTOFF_HOUR } from "./rules.ts";

// Delivery-date maths, all in code (decisions 26-28, 35). Sam never counts days.
// A "day" here is a calendar date in UAE time, stored as a UTC midnight Date so adding days is exact.

export type Day = Date; // UTC midnight of a UAE calendar date

const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function makeDay(y: number, m: number, d: number): Day {
  const day = new Date(Date.UTC(y, m - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) {
    throw new Error(`Not a real date: ${y}-${m}-${d}`);
  }
  return day;
}

export function addDays(day: Day, n: number): Day {
  return new Date(day.getTime() + n * 86_400_000);
}

export function isoDay(day: Day): string {
  return day.toISOString().slice(0, 10);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** "Saturday, 5 December 2026" */
export function formatDayEn(day: Day): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(day);
}

/** «السبت، 5 ديسمبر 2026» (Western digits, Gregorian calendar). */
export function formatDayAr(day: Day): string {
  return new Intl.DateTimeFormat("ar-u-nu-latn-ca-gregory", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(day);
}

/** The UAE wall-clock date and time of an instant (Asia/Dubai). */
export function uaeWallClock(instant: Date): { day: Day; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: STORE_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return { day: makeDay(+parts.year, +parts.month, +parts.day), hour: +parts.hour, minute: +parts.minute };
}

// ---------- Public holidays (business/docs/holidays.md, decision 26/37) ----------

export type Holiday = { day: Day; name: string };
export type HolidayList = { days: Map<string, string>; years: Set<number> };

/**
 * Reads the holiday table: "| Thu 1 Jan 2026 | New Year's Day | fixed |" or
 * "| Thu 19 Mar – Sun 22 Mar 2026 | Eid al-Fitr ... | ... |". Every weekday written in the doc must match the
 * real weekday of that date, else this throws (then the tool fails safely and Sam hands off).
 */
export function parseHolidays(text: string): HolidayList {
  const days = new Map<string, string>();
  const years = new Set<number>();
  for (const line of text.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length < 4) continue;
    const [, when, name] = cells;
    const re = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+(\d{4}))?/g;
    const found = [...when.matchAll(re)];
    if (!found.length) continue;
    const yearAtEnd = /(\d{4})\s*$/.exec(when);
    if (!yearAtEnd) throw new Error(`holidays.md: no year in "${when}"`);
    const dates = found.map((m) => {
      const y = Number(m[4] ?? yearAtEnd[1]);
      const day = makeDay(y, MONTHS_SHORT.indexOf(m[3].toLowerCase()) + 1, Number(m[2]));
      const weekday = WEEKDAYS[day.getUTCDay()].slice(0, 3);
      if (weekday !== m[1].toLowerCase()) throw new Error(`holidays.md: ${m[0]} is not a ${m[1]}`);
      return day;
    });
    const first = dates[0];
    const last = dates[dates.length - 1];
    if (last < first) throw new Error(`holidays.md: range goes backwards in "${when}"`);
    const holidayName = name.replace(/\s*\(.*\)\s*$/, "").trim();
    for (let d = first; d <= last; d = addDays(d, 1)) {
      days.set(isoDay(d), holidayName);
      years.add(d.getUTCFullYear());
    }
  }
  if (!days.size) throw new Error("holidays.md: no holidays found");
  return { days, years };
}

/** Re-read on every call (cheap), so a doc edit shows up without a restart. */
export function loadHolidays(): HolidayList {
  return parseHolidays(fs.readFileSync(path.join(DOCS_DIR, "holidays.md"), "utf8"));
}

// ---------- Working days ----------

export class BeyondHolidayListError extends Error {}

/** Mon-Sat and not a public holiday (delivery.md). Throws if the year is not in the holiday list. */
export function isWorkingDay(day: Day, holidays: HolidayList): boolean {
  if (!holidays.years.has(day.getUTCFullYear())) {
    throw new BeyondHolidayListError(`No holiday list for ${day.getUTCFullYear()}`);
  }
  return day.getUTCDay() !== 0 && !holidays.days.has(isoDay(day));
}

export function nextWorkingDay(day: Day, holidays: HolidayList): Day {
  let d = addDays(day, 1);
  while (!isWorkingDay(d, holidays)) d = addDays(d, 1);
  return d;
}

/**
 * Decision 27: the working day an order counts as. At or after 6:00 pm -> next calendar day;
 * then Sundays and public holidays move on to the next working day.
 */
export function orderCountsAs(day: Day, hour: number, holidays: HolidayList): Day {
  let d = hour >= CUTOFF_HOUR ? addDays(day, 1) : day;
  while (!isWorkingDay(d, holidays)) d = addDays(d, 1);
  return d;
}

/** Dubai: next working day. Other emirates: 1-2 working days (a range). */
export function estimateDelivery(
  counted: Day,
  dubai: boolean,
  holidays: HolidayList,
): { from: Day; to: Day | null } {
  const first = nextWorkingDay(counted, holidays);
  if (dubai) return { from: first, to: null };
  return { from: first, to: nextWorkingDay(first, holidays) };
}

// ---------- Approved estimate sentences (decisions 28, 31, 32; prompt rule 25) ----------

export const ESTIMATE_TAIL_EN = "This is an estimate, not a guarantee.";
export const ESTIMATE_TAIL_AR = "هذا تقدير وليس ضمانًا.";

export function estimateSentenceEn(from: Day, to: Day | null): string {
  return to
    ? `Estimated delivery: between ${formatDayEn(from)} and ${formatDayEn(to)}. ${ESTIMATE_TAIL_EN}`
    : `Estimated delivery: ${formatDayEn(from)}. ${ESTIMATE_TAIL_EN}`;
}

export function estimateSentenceAr(from: Day, to: Day | null): string {
  return to
    ? `التوصيل المتوقع: بين ${formatDayAr(from)} و${formatDayAr(to)}. ${ESTIMATE_TAIL_AR}`
    : `التوصيل المتوقع: ${formatDayAr(from)}. ${ESTIMATE_TAIL_AR}`;
}

export { WEEKDAYS };
