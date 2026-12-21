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
export type JournalWeek = {
  scope: string;
  entry: WeeklyReflection | null;
  drafts: string[];
  draftPeriods: Array<{ week_start: string } & ReflectionPeriod>;
  period: ReflectionPeriod;
  monthlyFacts: WeekFact[] | null;
  provisional: boolean;
  legacyMonth: string | null;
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
  };
export type JournalPage = {
  entries: Array<{
    period: string;
    kind: "month" | "week" | "monthly";
    month_start: string | null;
    preview: string | null;
  }>;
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

/** New records use the date of the recurring Sunday, even when filled later. */
export function reflectionPeriod(week: string): ReflectionPeriod {
  const sunday = shiftDay(week, 6);
  const monthly = sunday.slice(0, 7) !== shiftDay(sunday, 7).slice(0, 7);
  return {
    reflection_type: monthly ? "monthly" : "weekly",
    month_start: monthly ? monthStartKey(fromDateKey(sunday)) : null,
  };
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
