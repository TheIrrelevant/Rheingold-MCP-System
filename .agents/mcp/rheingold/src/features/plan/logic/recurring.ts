/*
 * ---metadata---
 * type: app-source
 * @description: Recurring section of masterplan.md: tag parsing (daily, weekly, monthly, date, windows), due checks and the items due on a given day. Pure.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: no empty name in a list, no hour the clock skips (REL-10a reviews 1 and 2)
 */

export type Cadence = "daily" | "weekly" | "monthly" | "date";

export interface RecurringItem {
  cadence: Cadence;
  /** The schedule, such as "mon,wed", "end", or "2026-11-10" for a date item. Empty for plain daily. */
  when: string;
  /** HH:MM; only important items carry a time (timed event with a reminder). */
  time?: string;
  /** First and last day (YYYY-MM-DD) of the window; open when absent. */
  from?: string;
  until?: string;
  task: string;
}

export interface RecurringDue {
  /** Local date and weekday, such as "2026-11-04 wed". */
  today: string;
  due: RecurringItem[];
  /** Lines in the Recurring section whose tag could not be read. */
  invalid: string[];
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ITEM = /^\s*[-*]\s*(?:\[[ xX]\]\s*)?\[(daily|weekly|monthly|date)(?:\s*([:;])\s*([^\]]*))?\]\s*(.+)$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;

/** The names the schedule section may have. */
export const SCHEDULE = "(?:Daily Jobs|Calendar|Recurring)";

/** Index of the `## <name>` heading, -1 without one. */
export const sectionStart = (lines: string[], name: string): number => lines.findIndex((line) => new RegExp(`^##\\s+(?:[^\\w\\s]+\\s+)?${name}\\b`, "iu").test(line));

/** Lines of a `## <name>` section (an emoji before the name is allowed), up to the next level-2 heading. */
export function sectionLines(text: string, name: string): string[] {
  const lines = text.split("\n");
  const start = sectionStart(lines, name);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return end < 0 ? rest : rest.slice(0, end);
}

export function ymd(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A day that exists; "2026-02-30" is none. */
function isDay(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  return YMD.test(text) && ymd(new Date(year, month - 1, day)) === text;
}

/** False for a time the local clock skips on that day, when summer time begins. */
function onClock(day: string, time: string): boolean {
  const at = new Date(`${day}T${time}:00`);
  return at.getHours() * 60 + at.getMinutes() === Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function lastDayOfMonth(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

/** True when one schedule token matches the date; undefined when the token is unknown. */
function matches(cadence: Cadence, token: string, date: Date): boolean | undefined {
  if (cadence === "date") return isDay(token) ? ymd(date) === token : undefined;
  if (cadence === "daily") {
    if (token === "") return true;
    if (token === "weekdays") return date.getDay() >= 1 && date.getDay() <= 5;
    return undefined;
  }
  if (cadence === "weekly") {
    // One name per token: "tue thu" or "tuethu" without its comma is no day, not a Tuesday.
    const day = /^(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat|(?:sun|mon|tues|wednes|thurs|fri|satur)day)$/.test(token) ? DAYS.indexOf(token.slice(0, 3)) : -1;
    return day < 0 ? undefined : date.getDay() === day;
  }
  if (token === "start") return date.getDate() === 1;
  if (token === "end") return date.getDate() === lastDayOfMonth(date);
  if (/^\d{1,2}$/.test(token)) {
    const day = Number(token);
    if (day < 1 || day > 31) return undefined;
    return date.getDate() === Math.min(day, lastDayOfMonth(date));
  }
  return undefined;
}

export const tokensOf = (item: RecurringItem) => (item.when === "" ? [""] : item.when.split(",").map((token) => token.trim()));

/** True when a day (YYYY-MM-DD) lies in the item's from/until window. */
export const inWindow = (item: RecurringItem, day: string): boolean => !((item.from && day < item.from) || (item.until && day > item.until));

/** "tue,thu; from 2026-11-05; until 2026-11-26" or "2026-11-10 18:30" -> item fields; undefined when malformed. */
function readSpec(cadence: Cadence, spec: string, task: string): RecurringItem | undefined {
  const [head, ...mods] = spec.split(";").map((part) => part.trim().toLowerCase());
  const item: RecurringItem = { cadence, when: head, task };
  const words = head.split(/\s+/);
  if (words.length === 2 && HM.test(words[1])) {
    item.when = words[0];
    item.time = words[1].padStart(5, "0");
  }
  for (const mod of mods) {
    const found = /^(from|until)\s+(\d{4}-\d{2}-\d{2})$/.exec(mod);
    const edge = found?.[1] as "from" | "until" | undefined;
    if (found && edge && !item[edge] && isDay(found[2])) item[edge] = found[2];
    else if (HM.test(mod) && !item.time) item.time = mod.padStart(5, "0");
    else return undefined;
  }
  if (item.from && item.until && item.from > item.until) return undefined;
  if (cadence !== "daily" && item.when === "") return undefined;
  const probe = new Date(2026, 0, 1);
  if (!tokensOf(item).every((token) => (token !== "" || item.when === "") && matches(cadence, token, probe) !== undefined)) return undefined;
  if (cadence === "date" && !tokensOf(item).every((day) => !inWindow(item, day) || onClock(day, item.time ?? "12:00"))) return undefined;
  // A date row none of whose days its own window holds contradicts itself.
  return cadence !== "date" || tokensOf(item).some((day) => inWindow(item, day)) ? item : undefined;
}

/** The item of one list row; undefined when its tag cannot be read. */
export function readRow(line: string): RecurringItem | undefined {
  const found = ITEM.exec(line);
  const spec = `${found?.[2] === ";" ? ";" : ""}${(found?.[3] ?? "").trim()}`;
  return found ? readSpec(found[1] as Cadence, spec, found[4].trim()) : undefined;
}

export function parseRecurring(text: string): { items: RecurringItem[]; invalid: string[] } {
  const items: RecurringItem[] = [];
  const invalid: string[] = [];
  let generated = false;
  for (const line of sectionLines(text, SCHEDULE)) {
    // Generated calendar views (month grid, 14-day agenda, week table) are output, not plan items.
    const view = /<!--\s*calendar-view:\w+:(start|end)\s*-->/.exec(line);
    if (view) generated = view[1] === "start";
    if (generated || view) continue;
    if (!/^\s*[-*]\s/.test(line)) continue;
    const item = readRow(line);
    if (item) items.push(item);
    else invalid.push(line.trim());
  }
  return { items, invalid };
}

/** True when the item falls on `date` (local time) inside its from/until window. */
export function isDue(item: RecurringItem, date: Date): boolean {
  return inWindow(item, ymd(date)) && tokensOf(item).some((token) => matches(item.cadence, token, date) === true);
}

/** Items due on `date` (local time): daily, weekly, monthly, then one-off dates. */
export function recurringDue(text: string, date: Date): RecurringDue {
  const { items, invalid } = parseRecurring(text);
  const order: Cadence[] = ["daily", "weekly", "monthly", "date"];
  const due = items.filter((item) => isDue(item, date)).sort((a, b) => order.indexOf(a.cadence) - order.indexOf(b.cadence));
  return { today: `${ymd(date)} ${DAYS[date.getDay()]}`, due, invalid };
}
