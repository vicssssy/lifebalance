import {
  defaultReflectionSettings,
  type ReflectionScheduleContext,
  type ReflectionSettings,
  shiftDay,
} from "../domain/reflection";

export async function readReflectionContext(
  db: D1Database,
  workspaceId: string,
  timezone: string,
): Promise<ReflectionScheduleContext> {
  const [preferences, history, entries, legacy] = await db.batch([
    db
      .prepare(
        "SELECT weekday,local_time,timezone,reminders_enabled,effective_week,revision FROM reflection_settings WHERE workspace_id=?",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT effective_week,weekday FROM reflection_schedule_history WHERE workspace_id=? ORDER BY effective_week DESC",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT week_start,planned_date,reflection_type,month_start,status FROM weekly_reflections WHERE workspace_id=?",
      )
      .bind(workspaceId),
    db.prepare("SELECT month FROM reflections WHERE workspace_id=?").bind(workspaceId),
  ]);
  const row = preferences?.results[0] as
    (Omit<ReflectionSettings, "reminders_enabled"> & { reminders_enabled: number }) | undefined;
  const settings = row
    ? { ...row, reminders_enabled: Boolean(row.reminders_enabled) }
    : defaultReflectionSettings(timezone);
  return {
    settings,
    history: (history?.results ?? []) as ReflectionScheduleContext["history"],
    entries: ((entries?.results ?? []) as ReflectionScheduleContext["entries"]).map((entry) => ({
      ...entry,
      planned_date: entry.planned_date ?? shiftDay(entry.week_start, 6),
    })),
    legacyMonths: ((legacy?.results ?? []) as { month: string }[]).map((row) => row.month),
  };
}
