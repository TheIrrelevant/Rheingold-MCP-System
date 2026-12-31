/*
 * ---metadata---
 * type: app-source
 * @description: The date of a signature (audit A3, REL-11c): a new one is a time the clock in Berlin shows, `YYYY-MM-DD HH:MM`, at most ten minutes ahead; an old one may also be a day alone (its end) or carry an offset (converted). Anything else is a bad date. The agency works on Berlin time, so the zone is part of the file format. Pure; the time now comes in.
 * @layer: business
 * @depends: none
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: seconds, a day alone counts from its first minute (REL-11c reviews 1, 2)
 */
const BERLIN = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
const AHEAD = 10 * 60_000;

/** The first moment the clock in Berlin shows this time; undefined for a time it never shows (30 February, the hour lost in March). */
function shown(text: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) return undefined;
  return ["+02:00", "+01:00"].map((zone) => Date.parse(`${text.replace(" ", "T")}:00${zone}`)).find((ms) => !Number.isNaN(ms) && BERLIN.format(ms) === text);
}

/** When a signature was made, to the minute; undefined for a date nobody can read. */
export function instant(date = ""): number | undefined {
  const text = date.trim();
  const [, day, time, zone] = /^(\d{4}-\d{2}-\d{2})[ T]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d)?\s*(Z|[+-]\d{2}:\d{2})$/i.exec(text) ?? [];
  if (day) {
    const at = Date.parse(`${day}T${time}:00${zone.toUpperCase()}`);
    return shown(`${day} 12:00`) === undefined || Number.isNaN(at) ? undefined : at;
  }
  return shown(text) ?? shown(`${text} 23:59`);
}

const ahead = (at: number, now: number | undefined) => now !== undefined && at > now + AHEAD;

/** A date that cannot be read, or lies ahead: it would lock everyone else out of the next stage move. A day alone lies ahead only when it has not begun. */
export function isBad(date = "", now: number | undefined): boolean {
  const at = instant(date);
  const day = shown(`${date.trim()} 00:00`);
  return at === undefined || (day === undefined ? ahead(at, now) : now !== undefined && day > now);
}

/** Why a new signature may not have this date; undefined when it may. */
export function dateRefusal(date: string, now: number | undefined): string | undefined {
  const at = shown(date);
  if (at !== undefined && !ahead(at, now)) return undefined;
  const clock = now === undefined ? "" : `; it is now ${BERLIN.format(now)} in Berlin`;
  return `the date "${date}" ${at === undefined ? "is no time in Berlin of the form YYYY-MM-DD HH:MM" : "lies ahead"}${clock}`;
}
