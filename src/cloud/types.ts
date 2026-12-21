import type { Answers, PlanChange, ReflectionType } from "@/domain/reflection";
import type { PlannerRecords } from "@/domain/occurrences";
import type {
  Action,
  Attachment,
  Goal,
  LifeArea,
  Reflection,
  RitualItem,
  Schedule,
} from "@/domain/types";

export interface CloudWorkspacePayload {
  source: PlannerRecords;
  goals: Goal[];
  reflections: Reflection[];
  attachments: Attachment[];
  lifeAreas: LifeArea[];
}

export interface LegacyWorkspaceSnapshot {
  seededFor: string;
  source: PlannerRecords;
  goals: Goal[];
  reflections: Reflection[];
  attachments: Attachment[];
}

export interface CloudActionDraft {
  goalId: string | null;
  newGoal?: { lifeAreaId: string; resultText: string; whyImportant: string | null } | null;
  name: string;
  type: Action["type"];
  description: string | null;
  durationSeconds: number | null;
  whyImportant: string | null;
  helpsWith: string | null;
  startDate: string;
  endDate: string | null;
  reminderEnabled: boolean;
  reminderTime: string | null;
  lifeAreaId: string;
  ritualItems: Array<{
    name: string;
    description: string | null;
    durationSeconds?: number | null;
  }>;
  attachments: Array<Pick<Attachment, "type" | "url" | "title">>;
  schedules: Array<
    Pick<
      Schedule,
      "repeat_type" | "scheduled_date" | "weekdays" | "start_time" | "duration_seconds"
    >
  >;
}

export interface CloudActionConfigurationDraft {
  goalId: string | null;
  name: string;
  description: string | null;
  durationSeconds: number | null;
  whyImportant: string | null;
  startDate: string;
  endDate: string | null;
  reminderEnabled: boolean;
  reminderTime: string | null;
  lifeAreaId: string;
  ritualItems: Array<{
    id?: string;
    name: string;
    description: string | null;
  }>;
  attachments: Array<{
    id?: string;
    type: Attachment["type"];
    url: string;
    title: string | null;
  }>;
  schedules: Array<{
    id?: string;
    repeat_type: Schedule["repeat_type"];
    scheduled_date: string | null;
    weekdays: number[];
    start_time: string | null;
    duration_seconds: number | null;
  }>;
}

export type CloudWorkspaceOperation =
  | {
      type: "saveReflectionSettings";
      weekday: number;
      local_time: string;
      timezone: string;
      reminders_enabled: boolean;
      revision: number;
      endpoint?: string;
    }
  | {
      type: "writeWeek";
      week: string;
      timezone: string;
      mode: "draft" | "complete" | "edit";
      answers: Answers;
      revision: number;
      reflectionType?: ReflectionType;
    }
  | {
      type: "planWeek";
      week: string;
      timezone: string;
      changes: PlanChange[];
      effectiveFrom?: string;
    }
  | {
      type: "createGoal";
      lifeAreaId: string;
      resultText: string;
      whyImportant: string | null;
    }
  | { type: "updateGoal"; goalId: string; resultText: string; whyImportant: string | null }
  | { type: "setGoalStatus"; goalId: string; status: Goal["status"]; closedOn: string }
  | { type: "deleteArchivedGoal"; goalId: string }
  | { type: "createAction"; draft: CloudActionDraft }
  | {
      type: "updateActionConfiguration";
      timezone?: string;
      actionId: string;
      draft: CloudActionConfigurationDraft;
    }
  | {
      type: "updateAction";
      timezone?: string;
      actionId: string;
      patch: Partial<
        Pick<
          Action,
          | "name"
          | "description"
          | "duration_seconds"
          | "why_important"
          | "helps_with"
          | "start_date"
          | "end_date"
        >
      >;
    }
  | { type: "addRitualItem"; actionId: string; name: string; sortOrder: number }
  | {
      type: "updateRitualItem";
      itemId: string;
      patch: Partial<Pick<RitualItem, "name" | "description" | "duration_seconds" | "sort_order">>;
    }
  | { type: "reorderRitualItems"; orderedIds: string[] }
  | {
      type: "updateSchedule";
      timezone?: string;
      scheduleId: string;
      patch: Partial<
        Pick<Schedule, "weekdays" | "scheduled_date" | "start_time" | "duration_seconds">
      >;
    }
  | {
      type: "rescheduleOccurrence";
      scheduleId: string;
      fromDate: string;
      date: string;
      startTime: string | null;
      durationSeconds: number | null;
    }
  | {
      type: "setCompletion";
      actionId: string;
      scheduleId: string;
      date: string;
      status: "completed" | "skipped";
    }
  | { type: "removeCompletion"; scheduleId: string; date: string }
  | {
      type: "setRitualItemCompletion";
      ritualItemId: string;
      scheduleId: string;
      date: string;
      done: boolean;
    }
  | {
      type: "saveReflection";
      month: string;
      answers: Partial<
        Pick<
          Reflection,
          "real_result" | "effective_actions" | "obstacles" | "system_change" | "next_experiment"
        >
      >;
    };
