import { addDays } from '../../../shared/lib/calendar';
import { monthLabel } from '../../../shared/lib/months';

function mondayOf(date: Date): Date {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function formatRange(start: Date): string {
  const end = addDays(start, 6);
  const startYear = start.getFullYear();
  const startMonth = monthLabel(start.getMonth() + 1).slice(0, 3);
  const endYear = end.getFullYear();
  const endMonth = monthLabel(end.getMonth() + 1).slice(0, 3);
  const endPrefix = endYear !== startYear ? `${endYear} ${endMonth} ` : endMonth !== startMonth ? `${endMonth} ` : '';
  return `${startYear} ${startMonth} ${start.getDate()}-${endPrefix}${end.getDate()}`;
}

/** The date range for an ISO week key from the Analytics API. */
export function formatWeekBucketLabel(label: string): string {
  const match = /^(\d{4}) W(0[1-9]|[1-4]\d|5[0-3])$/.exec(label);
  if (!match) return label;

  const year = Number(match[1]);
  const week = Number(match[2]);
  // ISO week 1 contains January 4.
  const start = addDays(mondayOf(new Date(year, 0, 4)), (week - 1) * 7);
  const nextYearStart = mondayOf(new Date(year + 1, 0, 4));
  return start < nextYearStart ? formatRange(start) : label;
}

export function formatCurrentWeekLabel(now: Date): string {
  return formatRange(mondayOf(now));
}
