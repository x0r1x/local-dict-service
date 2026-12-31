const MOMENT = /^(\d{2})\.(\d{2})\.(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function zonedParts(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value || "";
  return `${read("year")}-${read("month")}-${read("day")}T${read("hour")}:${read("minute")}:${read("second")}`;
}

export function businessMomentToUtc(
  text: string,
  timeZone: string,
): string | null {
  const match = MOMENT.exec(text.trim());
  if (!match) return null;
  const [, day, month, year, hour, minute, second] = match;
  const wanted = `${year}-${month}-${day}T${hour}:${minute}:${second || "00"}`;
  let utc = Date.parse(`${wanted}Z`);
  if (Number.isNaN(utc)) return null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const shown = zonedParts(new Date(utc), timeZone);
    const delta = Date.parse(`${wanted}Z`) - Date.parse(`${shown}Z`);
    if (delta === 0) break;
    utc += delta;
  }
  if (zonedParts(new Date(utc), timeZone) !== wanted) return null;
  return new Date(utc).toISOString();
}

export function formatBusinessMoment(value: unknown, timeZone: string): string {
  if (value == null || value === "") return "";
  const text = String(value);
  const instant = new Date(
    /Z$|[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}Z`,
  );
  if (Number.isNaN(instant.getTime())) return text;
  const parts = zonedParts(instant, timeZone);
  const [date, time] = parts.split("T");
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year} ${time.slice(0, 5)}`;
}

export function isOpenIntervalEnd(value: unknown): boolean {
  const text = String(value ?? "");
  return text.startsWith("9999-12-31");
}

export function formatBusinessDate(value: unknown): string {
  if (value == null || value === "") return "";
  const text = String(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) return text;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function nextIsoDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1))
    .toISOString()
    .slice(0, 10);
}

export function formatDayRange(start: string, end: string): string {
  const from = formatBusinessDate(start);
  const to = formatBusinessDate(end);
  return from === to ? from : `${from}–${to}`;
}

export function isBusinessDate(text: string) {
  return DATE.test(text);
}

export function formatUtcDate(instant: Date) {
  return `${pad(instant.getUTCDate())}.${pad(instant.getUTCMonth() + 1)}.${instant.getUTCFullYear()}`;
}
