import { fetchCloudWorkspace, mutateCloudWorkspace, readJournal } from "@/cloud/client";
import type { Reflection } from "@/domain/types";
import type {
  Answers,
  PlanChange,
  JournalWeek,
  ReflectionType,
  ReflectionScheduleContext,
  ReflectionSettings,
} from "@/domain/reflection";
import { currentReminderEndpoint } from "@/lib/reminders";
import { REFLECTION_QUESTIONS } from "@/domain/constants";

export function backupKey(data: JournalWeek, week: string) {
  return "reflection:" + data.scope + ":" + week;
}
export function recoverDraft(data: JournalWeek, week: string): Answers | null {
  if (data.entry?.status === "completed") return null;
  try {
    const raw = localStorage.getItem(backupKey(data, week));
    if (!raw) return null;
    const { revision, answers } = JSON.parse(raw);
    return revision === (data.entry?.revision ?? 0) &&
      REFLECTION_QUESTIONS.every(
        ({ field }) => answers[field] === null || typeof answers[field] === "string",
      )
      ? answers
      : null;
  } catch {
    return null;
  }
}

/** A pre-upgrade offline draft has the old weekly question wording. */
export function hasWeeklyLocalDraft(data: JournalWeek, week: string) {
  if (data.entry || !recoverDraft(data, week)) return false;
  try {
    const raw = localStorage.getItem(backupKey(data, week));
    return raw !== null && JSON.parse(raw).reflection_type !== "monthly";
  } catch {
    return false;
  }
}

export function writeWeek(
  week: string,
  answers: Answers,
  mode: "draft" | "complete" | "edit",
  revision: number,
  reflectionType: ReflectionType,
) {
  return mutateCloudWorkspace<{ revision: number }>({
    type: "writeWeek",
    week,
    answers,
    mode,
    revision,
    reflectionType,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}
export function planWeek(week: string, changes: PlanChange[], effectiveFrom?: string) {
  return mutateCloudWorkspace({
    type: "planWeek",
    week,
    changes,
    ...(effectiveFrom ? { effectiveFrom } : {}),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}

export async function fetchReflectionSettings() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const endpoint = await currentReminderEndpoint().catch(() => undefined);
  return readJournal<ReflectionScheduleContext>({
    type: "reflectionSettings",
    timezone,
    ...(endpoint ? { endpoint } : {}),
  });
}

export function saveReflectionSettings(settings: ReflectionSettings, endpoint?: string) {
  return mutateCloudWorkspace<ReflectionScheduleContext>({
    type: "saveReflectionSettings",
    weekday: settings.weekday,
    local_time: settings.local_time,
    timezone: settings.timezone,
    reminders_enabled: settings.reminders_enabled,
    revision: settings.revision,
    ...(endpoint ? { endpoint } : {}),
  });
}

export async function fetchReflections(): Promise<Reflection[]> {
  return (await fetchCloudWorkspace()).reflections;
}

export async function saveReflection(input: {
  userId?: string;
  month: string;
  answers: Partial<
    Record<
      "real_result" | "effective_actions" | "obstacles" | "system_change" | "next_experiment",
      string | null
    >
  >;
}): Promise<void> {
  await mutateCloudWorkspace({
    type: "saveReflection",
    month: input.month,
    answers: input.answers,
  });
}
