import { addDays, fromDateKey, toDateKey, isoWeekday, formatDayShort } from "./schedule";
import { factsForRange, occurrencesForDate, type OccurrenceSource } from "./occurrences";
import type { Reflection, Occurrence } from "./types";

export function upcomingSchedules(source: OccurrenceSource, from: string, end: string) {
  const upcoming = new Map<string, Occurrence>();
  for (let day = from; day <= end; day = shiftDay(day, 1)) {
    for (const item of occurrencesForDate(source, day, "active-plan")) {
      if (!item.completed && !item.skipped && !upcoming.has(item.schedule.id))
        upcoming.set(item.schedule.id, item);
    }
  }
  return upcoming;
}

export type Answers = Omit<Reflection, "month" | "id">;
export type JournalWeek = { scope: string; entry: WeeklyReflection | null; drafts: string[] };
export type WeekFact = {
  id: string;
  name: string;
  planned: number;
  completed: number;
  skipped: number;
};
export type WeeklyReflection = Answers & {
  id: string;
  week_start: string;
  week_end: string;
  status: "draft" | "completed";
  revision: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  facts: WeekFact[] | null;
};
export type JournalPage = {
  entries: Array<{ period: string; kind: "month" | "week"; preview: string | null }>;
  more: boolean;
};
export type PlanChange = {
  scheduleId: string;
  weekdays: number[];
  startTime: string | null;
  durationSeconds: number | null;
  onlyWeek: boolean;
  date: string | null;
  target: string | null;
};

export function shiftDay(key: string, n: number) {
  return toDateKey(addDays(fromDateKey(key), n));
}
export function monday(key: string) {
  return shiftDay(key, 1 - isoWeekday(fromDateKey(key)));
}
export function reviewWeek(today: string) {
  return monday(shiftDay(today, -6));
}
export function weekLabel(start: string) {
  const a = fromDateKey(start),
    b = addDays(a, 6);
  if (a.getFullYear() !== b.getFullYear())
    return `${formatDayShort(a)} ${a.getFullYear()} – ${formatDayShort(b)} ${b.getFullYear()}`;
  const label =
    a.getMonth() === b.getMonth()
      ? `${a.getDate()}–${formatDayShort(b)}`
      : `${formatDayShort(a)} – ${formatDayShort(b)}`;
  return a.getFullYear() === new Date().getFullYear() ? label : label + " " + a.getFullYear();
}

export function weekFacts(source: OccurrenceSource, start: string, today: string): WeekFact[] {
  const end = shiftDay(start, 6);
  return factsForRange(source, start, end < today ? end : today).map(({ action, ...counts }) => ({
    id: action.id,
    name: action.name,
    ...counts,
  }));
}
