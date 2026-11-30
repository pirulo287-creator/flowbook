const LOCAL_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const BUSINESS_TIME_ZONE = 'America/Caracas';

export function isValidLocalDate(date: string): boolean {
  if (!LOCAL_DATE_PATTERN.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function localDateTimeToWallClockMilliseconds(value: string): number | null {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (!match) return null;

  const [, yearValue, monthValue, dayValue, hourValue, minuteValue, secondValue = '0'] = match;
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const hour = Number(hourValue);
  const minute = Number(minuteValue);
  const second = Number(secondValue);
  if (
    !isValidLocalDate(`${yearValue}-${monthValue}-${dayValue}`) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  return Date.UTC(year, month - 1, day, hour, minute, second);
}

export function currentLocalDateTimeInTimeZone(
  timeZone: string,
  now: Date = new Date()
): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

export function localDateTimeToMinutes(value: string): number | null {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (!match) return null;

  const [, yearValue, monthValue, dayValue, hourValue, minuteValue, secondValue = '0'] = match;
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const hour = Number(hourValue);
  const minute = Number(minuteValue);
  const second = Number(secondValue);
  if (
    !isValidLocalDate(`${yearValue}-${monthValue}-${dayValue}`) ||
    hour > 23 ||
    minute > 59 ||
    second !== 0
  ) {
    return null;
  }

  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000) * 1440 + hour * 60 + minute;
}

export function localDateTimeString(date: string, minutesSinceMidnight: number): string | null {
  if (!isValidLocalDate(date) || !Number.isInteger(minutesSinceMidnight)) return null;
  const dayOffset = Math.floor(minutesSinceMidnight / 1440);
  const minuteOfDay = ((minutesSinceMidnight % 1440) + 1440) % 1440;
  const [year, month, day] = date.split('-').map(Number);
  const resultingDate = new Date(Date.UTC(year, month - 1, day + dayOffset));
  const resultingDateString = [
    resultingDate.getUTCFullYear().toString().padStart(4, '0'),
    String(resultingDate.getUTCMonth() + 1).padStart(2, '0'),
    String(resultingDate.getUTCDate()).padStart(2, '0'),
  ].join('-');
  const hours = Math.floor(minuteOfDay / 60);
  const minutes = minuteOfDay % 60;
  return `${resultingDateString} ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
}

export function localWeekday(date: string): number | null {
  if (!isValidLocalDate(date)) return null;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function minutesAfterMidnight(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function localDateStringFromMinutes(minutes: number): string | null {
  if (!Number.isInteger(minutes)) return null;
  const date = new Date(Math.floor(minutes / 1440) * 86_400_000);
  if (Number.isNaN(date.getTime())) return null;
  return [
    date.getUTCFullYear().toString().padStart(4, '0'),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

export function minutesOfLocalDay(minutes: number): number {
  return ((minutes % 1440) + 1440) % 1440;
}
