type DateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
};

export type EquitySession = {
  isOpen: boolean;
  label: string;
  reason: string;
  localDate: string;
};

const NEW_YORK = "America/New_York";

function getDateParts(timestampSeconds: bigint): DateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: NEW_YORK,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(formatter.formatToParts(Number(timestampSeconds) * 1000).map((part) => [part.type, part.value]));
  const localDate = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: localDate.getUTCDay(),
  };
}

function observedFixedHoliday(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  if (weekday === 6) date.setUTCDate(date.getUTCDate() - 1);
  if (weekday === 0) date.setUTCDate(date.getUTCDate() + 1);
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function nthWeekday(year: number, month: number, weekday: number, occurrence: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  return dateKey(year, month, 1 + offset + (occurrence - 1) * 7);
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0));
  const offset = (last.getUTCDay() - weekday + 7) % 7;
  return dateKey(year, month, last.getUTCDate() - offset);
}

function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function marketHolidayName(parts: DateParts): string | null {
  const current = dateKey(parts.year, parts.month, parts.day);
  const easter = easterSunday(parts.year);
  easter.setUTCDate(easter.getUTCDate() - 2);
  const holidays = new Map<string, string>([
    [observedFixedHoliday(parts.year, 1, 1), "New Year's Day"],
    [nthWeekday(parts.year, 1, 1, 3), "Martin Luther King Jr. Day"],
    [nthWeekday(parts.year, 2, 1, 3), "Presidents' Day"],
    [dateKey(easter.getUTCFullYear(), easter.getUTCMonth() + 1, easter.getUTCDate()), "Good Friday"],
    [lastWeekday(parts.year, 5, 1), "Memorial Day"],
    [observedFixedHoliday(parts.year, 6, 19), "Juneteenth"],
    [observedFixedHoliday(parts.year, 7, 4), "Independence Day"],
    [nthWeekday(parts.year, 9, 1, 1), "Labor Day"],
    [nthWeekday(parts.year, 11, 4, 4), "Thanksgiving Day"],
    [observedFixedHoliday(parts.year, 12, 25), "Christmas Day"],
  ]);
  return holidays.get(current) ?? null;
}

export function getUsEquitySession(timestampSeconds: bigint): EquitySession {
  const parts = getDateParts(timestampSeconds);
  const localDate = dateKey(parts.year, parts.month, parts.day);
  const holiday = marketHolidayName(parts);
  if (holiday) {
    return { isOpen: false, label: "US market closed", reason: holiday, localDate };
  }
  if (parts.weekday === 0 || parts.weekday === 6) {
    return { isOpen: false, label: "US market closed", reason: "weekend", localDate };
  }
  const minutes = parts.hour * 60 + parts.minute;
  const isOpen = minutes >= 9 * 60 + 30 && minutes < 16 * 60;
  return {
    isOpen,
    label: isOpen ? "US market hours" : "US market closed",
    reason: isOpen ? "regular session" : "overnight",
    localDate,
  };
}
