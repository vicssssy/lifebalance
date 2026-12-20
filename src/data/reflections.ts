import { fetchCloudWorkspace, mutateCloudWorkspace } from "@/cloud/client";
import type { Reflection } from "@/domain/types";
import type { Answers, PlanChange, JournalWeek } from "@/domain/reflection";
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

export function writeWeek(
  week: string,
  answers: Answers,
  mode: "draft" | "complete" | "edit",
  revision: number,
) {
  return mutateCloudWorkspace<{ revision: number }>({
    type: "writeWeek",
    week,
    answers,
    mode,
    revision,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}
export function planWeek(week: string, changes: PlanChange[]) {
  return mutateCloudWorkspace({
    type: "planWeek",
    week,
    changes,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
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
