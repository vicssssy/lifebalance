import {
  addDays,
  fromDateKey,
  toDateKey,
  isoWeekday,
  formatDayShort,
  formatMonthTitle,
  monthStartKey,
} from "./schedule";
import { factsForRange, occurrencesForDate, type OccurrenceSource } from "./occurrences";
import type { Reflection, Occurrence, Action, Goal, Schedule } from "./types";
import { REFLECTION_QUESTIONS } from "./constants";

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
export type ReflectionType = "weekly" | "monthly";
export type ReflectionPeriod = { reflection_type: ReflectionType; month_start: string | null };
export type ReflectionSettings = {
  weekday: number;
  local_time: string;
  timezone: string;
  reminders_enabled: boolean;
  effective_week: string;
  revision: number;
};
export type ReflectionCycle = ReflectionPeriod & { week_start: string; planned_date: string };
export type ReflectionScheduleContext = {
  settings: ReflectionSettings;
  history: Array<{ effective_week: string; weekday: number }>;
  entries: Array<ReflectionCycle & { status: "draft" | "completed" }>;
  legacyMonths: string[];
  deviceEnabled?: boolean;
};
export type PreviousExperiment = ReflectionPeriod & {
  period: string;
  next_experiment: string;
};
export type JournalWeek = {
  scope: string;
  entry: WeeklyReflection | null;
  drafts: string[];
  draftPeriods: Array<{ week_start: string } & ReflectionPeriod>;
  period: ReflectionPeriod;
  monthlyFacts: WeekFact[] | null;
  provisional: boolean;
  legacyMonth: string | null;
  previousExperiment: PreviousExperiment | null;
};
export type WeekFact = {
  id: string;
  name: string;
  planned: number;
  completed: number;
  skipped: number;
};
export type WeeklyReflection = Answers &
  ReflectionPeriod & {
    id: string;
    week_start: string;
    week_end: string;
    status: "draft" | "completed";
    revision: number;
    created_at: string;
    updated_at: string;
    completed_at: string | null;
    facts: WeekFact[] | null;
    reflection_timezone: string | null;
    facts_finalized_at: string | null;
    planned_date: string | null;
  };
export type JournalPage = {
  entries: Array<{
    period: string;
    kind: "month" | "week" | "monthly";
    month_start: string | null;
    preview: string | null;
    ending: string;
  }>;
  more: boolean;
};
export type JournalMonth = {
  entries: JournalPage["entries"];
  earliest_month: string | null;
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

/** The scheduled local date determines the period, even when filled later. */
export function reflectionPeriod(week: string, weekday = 7): ReflectionPeriod {
  const date = shiftDay(week, weekday - 1);
  const monthly = date.slice(0, 7) !== shiftDay(date, 7).slice(0, 7);
  return {
    reflection_type: monthly ? "monthly" : "weekly",
    month_start: monthly ? monthStartKey(fromDateKey(date)) : null,
  };
}

export function reflectionLocalParts(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}

export function defaultReflectionSettings(timezone: string): ReflectionSettings {
  return {
    weekday: 7,
    local_time: "18:00",
    timezone,
    reminders_enabled: false,
    effective_week: "0001-01-01",
    revision: 0,
  };
}

export function cycleForWeek(context: ReflectionScheduleContext, week: string): ReflectionCycle {
  const saved = context.entries.find((entry) => entry.week_start === week);
  if (saved)
    return {
      week_start: week,
      planned_date: saved.planned_date,
      reflection_type: saved.reflection_type,
      month_start: saved.month_start,
    };
  const weekday = context.history.find((row) => row.effective_week <= week)?.weekday ?? 7;
  const period = reflectionPeriod(week, weekday);
  // A weekday change may put two scheduled dates in the last seven days of one
  // month. The first persisted monthly review keeps that month.
  const previousWeek = shiftDay(week, -7);
  const previousWeekday =
    context.history.find((row) => row.effective_week <= previousWeek)?.weekday ?? 7;
  const previousEntry = context.entries.find((row) => row.week_start === previousWeek);
  const previousPeriod = previousEntry ?? reflectionPeriod(previousWeek, previousWeekday);
  const taken =
    period.month_start &&
    (context.entries.some((row) => row.month_start === period.month_start) ||
      previousPeriod.month_start === period.month_start);
  return {
    week_start: week,
    planned_date: shiftDay(week, weekday - 1),
    ...(taken ? { reflection_type: "weekly" as const, month_start: null } : period),
  };
}

export function cycleCompleted(context: ReflectionScheduleContext, cycle: ReflectionCycle) {
  return (
    context.entries.some(
      (row) => row.week_start === cycle.week_start && row.status === "completed",
    ) || Boolean(cycle.month_start && context.legacyMonths.includes(cycle.month_start))
  );
}

export function currentReflectionWeek(context: ReflectionScheduleContext, today: string) {
  const current = monday(today);
  return cycleForWeek(context, current).planned_date <= today ? current : shiftDay(current, -7);
}

export function nextReflection(
  context: ReflectionScheduleContext,
  now = new Date(),
): ReflectionCycle {
  const { settings } = context;
  const local = reflectionLocalParts(settings.timezone, now);
  let week = monday(local.date);
  if (week < settings.effective_week) week = settings.effective_week;
  for (; ; week = shiftDay(week, 7)) {
    const cycle = cycleForWeek(context, week);
    // Future reminders use the new settings only. Existing drafts still have
    // their original type and identity, with the chosen new notification date.
    const date = shiftDay(week, settings.weekday - 1);
    if (
      (date > local.date || (date === local.date && settings.local_time >= local.time)) &&
      !cycleCompleted(context, cycle)
    )
      return { ...cycle, planned_date: date };
  }
}

export function applyReflectionSettings(
  context: ReflectionScheduleContext,
  settings: ReflectionSettings,
  now = new Date(),
): ReflectionScheduleContext {
  const local = reflectionLocalParts(settings.timezone, now);
  const week = monday(local.date);
  const old = cycleForWeek(context, week);
  const nextDate = shiftDay(week, settings.weekday - 1);
  const dayChanged = settings.weekday !== context.settings.weekday;
  // Once a scheduled day is over, its classification stays fixed; the new
  // cadence begins on the following Monday. A saved entry always wins.
  const effective =
    dayChanged &&
    (old.planned_date < local.date ||
      (old.planned_date === local.date && context.settings.local_time < local.time) ||
      nextDate < local.date ||
      context.entries.some((row) => row.week_start === week))
      ? shiftDay(week, 7)
      : week;
  const effectiveWeek =
    nextDate < local.date || (nextDate === local.date && settings.local_time < local.time)
      ? shiftDay(week, 7)
      : effective;
  const history = dayChanged
    ? [
        { effective_week: effective, weekday: settings.weekday },
        ...context.history.filter((row) => row.effective_week < effective),
      ]
    : context.history;
  const cadenceWeek = history[0]?.effective_week ?? week;
  return {
    ...context,
    settings: {
      ...settings,
      effective_week: cadenceWeek > effectiveWeek ? cadenceWeek : effectiveWeek,
    },
    history,
  };
}

/** DST gaps are caught on the first valid minute after the requested time.
 * A short catch-up window permits retries; the database deduplicates repeated
 * wall-clock times on a fall-back transition. */
export function reflectionReminderDue(settings: ReflectionSettings, now: Date) {
  if (!settings.reminders_enabled) return false;
  const local = reflectionLocalParts(settings.timezone, now);
  const week = monday(local.date);
  if (
    week < settings.effective_week ||
    shiftDay(week, settings.weekday - 1) !== local.date ||
    local.time < settings.local_time
  )
    return false;
  const earlier = reflectionLocalParts(settings.timezone, new Date(now.getTime() - 15 * 60_000));
  return earlier.date !== local.date || earlier.time < settings.local_time;
}

export function monthEnd(month: string) {
  const date = fromDateKey(month);
  return toDateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0));
}

export function periodLabel(week: string, period: ReflectionPeriod) {
  return period.month_start ? formatMonthTitle(fromDateKey(period.month_start)) : weekLabel(week);
}

export function monthReviewTitle(month: string) {
  return "Итоги " + formatDayShort(fromDateKey(month)).slice(2);
}

export function reflectionQuestions(type: ReflectionType) {
  return REFLECTION_QUESTIONS.map((q) => {
    const adapt = (text: string) =>
      type === "monthly"
        ? text
            .replaceAll("за неделю", "за месяц")
            .replaceAll("на следующей неделе", "в следующем месяце")
        : text;
    return {
      field: q.field,
      question: adapt(q.question),
      hint: "hint" in q ? adapt(q.hint) : undefined,
    };
  });
}

export function planRange(week: string, today: string, effectiveFrom?: string) {
  const next = shiftDay(week, 7);
  const from = effectiveFrom ?? (next < today ? today : next);
  return { from, end: effectiveFrom ? shiftDay(from, 6) : shiftDay(week, 13) };
}

/** Client default for a late review or a monthly review. */
export function defaultPlanDate(
  entry: Pick<WeeklyReflection, "reflection_type" | "week_start">,
  today: string,
) {
  return entry.reflection_type === "monthly" || shiftDay(entry.week_start, 13) < today
    ? today
    : undefined;
}

export type HistoricalAction = {
  effective_until: string;
  action: Action;
  goal: Goal | null;
  schedules: Schedule[];
};

/** Monthly reporting reads the configuration in force on each elapsed day.
 * Current completions and individual moves retain their stable identities. */
export function monthlyFacts(
  source: OccurrenceSource,
  history: HistoricalAction[],
  month: string,
  today: string,
): WeekFact[] {
  const facts = new Map<string, WeekFact>();
  const end = monthEnd(month);
  for (let day = month; day <= end && day <= today; day = shiftDay(day, 1)) {
    const previous = new Map<string, HistoricalAction>();
    for (const row of history) {
      if (day < row.effective_until && !previous.has(row.action.id))
        previous.set(row.action.id, row);
    }
    // A goal may have changed since this configuration was saved. Give each
    // historical goal its own identity within the temporary occurrence source.
    const goals = [...source.goals];
    const actions = source.actions.map((action) => {
      const old = previous.get(action.id);
      if (!old) return action;
      if (!old.goal) return old.action;
      const goalId = "reflection-history:" + action.id;
      goals.push({ ...old.goal, id: goalId });
      return { ...old.action, goal_id: goalId };
    });
    const schedules = source.schedules.filter((s) => !previous.has(s.action_id));
    for (const old of previous.values()) schedules.push(...old.schedules);
    const occurrences = occurrencesForDate(
      { ...source, actions, goals, schedules },
      day,
      "history",
    );
    const recorded = new Set(occurrences.map((o) => o.key));
    for (const occurrence of occurrences) {
      const { action, completed, skipped } = occurrence;
      const fact = facts.get(action.id) ?? {
        id: action.id,
        name: action.name,
        planned: 0,
        completed: 0,
        skipped: 0,
      };
      fact.planned++;
      fact.completed += Number(completed);
      fact.skipped += Number(skipped);
      fact.name = action.name;
      facts.set(action.id, fact);
    }
    // A terminal fact can survive even when its original schedule or goal was
    // omitted by a historical configuration (e.g. a later schedule replacement).
    for (const completion of source.completions) {
      if (!completion.schedule_id || completion.status === "in_progress") continue;
      const actualDate =
        source.occurrenceOverrides?.find(
          (o) =>
            o.schedule_id === completion.schedule_id &&
            o.original_date === completion.occurrence_date,
        )?.target_date ?? completion.occurrence_date;
      if (actualDate !== day) continue;
      const key = completion.schedule_id + ":" + completion.occurrence_date;
      if (recorded.has(key)) continue;
      const action = actions.find((a) => a.id === completion.action_id);
      if (!action) continue;
      const fact = facts.get(action.id) ?? {
        id: action.id,
        name: action.name,
        planned: 0,
        completed: 0,
        skipped: 0,
      };
      fact.planned++;
      fact.completed += Number(completion.status === "completed");
      fact.skipped += Number(completion.status === "skipped");
      facts.set(action.id, fact);
      recorded.add(key);
    }
  }
  return [...facts.values()];
}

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
