import { z } from "zod";
import {
  monday,
  shiftDay,
  weekFacts,
  upcomingSchedules,
  planRange,
  monthEnd,
  monthlyFacts,
  cycleForWeek,
  applyReflectionSettings,
  type HistoricalAction,
} from "@/domain/reflection";
import { readReflectionContext } from "./reflection-settings";
import { scheduleOn } from "@/domain/schedule";
import type { WeeklyReflection, PlanChange, PreviousExperiment } from "@/domain/reflection";
import { deleteArchivedGoalData } from "./delete-archived-goal";
import type { CloudWorkspacePayload, LegacyWorkspaceSnapshot } from "./types";
import { occurrencesForDate, type PlannerRecords } from "@/domain/occurrences";
import type {
  Action,
  Attachment,
  Completion,
  Goal,
  LifeArea,
  Occurrence,
  OccurrenceOverride,
  Reflection,
  RitualItem,
  RitualItemCompletion,
  Schedule,
} from "@/domain/types";
import { createLocalPreviewGoals, createLocalPreviewSource } from "@/lib/local-preview-demo";

const COOKIE_NAME = "lifebalance_workspace";
const MAX_BODY_BYTES = 2_000_000;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY = /^\d{4}-\d{2}-01$/;
const TIME_VALUE = /^\d{2}:\d{2}(?::\d{2})?$/;
const WORKSPACE_TOKEN = /^[a-f0-9]{64}$/;

const id = z.string().min(1).max(200);
const dateKey = z.string().regex(DATE_KEY);
const nullableText = (max = 20_000) => z.string().max(max).nullable();
const nullableNumber = z.number().int().nonnegative().max(31_536_000).nullable();
const actionType = z.enum(["ritual", "regular_action", "task", "time_slot", "preparation"]);
const goalStatus = z.enum(["active", "completed", "cancelled"]);

const actionSchema = z.object({
  id,
  goal_id: id.nullable(),
  name: z.string().min(1).max(500),
  type: actionType,
  description: nullableText(),
  duration_seconds: nullableNumber,
  why_important: nullableText(),
  helps_with: nullableText(),
  start_date: dateKey,
  end_date: dateKey.nullable().default(null),
  reminder_enabled: z.boolean().default(false),
  reminder_time: z.string().regex(TIME_VALUE).nullable().default(null),
  archived_at: nullableText(100),
  created_at: z.string().min(1).max(100),
});

const scheduleSchema = z.object({
  id,
  action_id: id,
  repeat_type: z.enum(["once", "weekly"]),
  scheduled_date: dateKey.nullable(),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  start_time: z.string().regex(TIME_VALUE).nullable(),
  duration_seconds: nullableNumber,
  status: z.enum(["planned", "cancelled"]),
});

const completionSchema = z.object({
  id,
  action_id: id,
  schedule_id: id.nullable(),
  occurrence_date: dateKey,
  completed_at: nullableText(100),
  status: z.enum(["completed", "in_progress", "skipped"]),
});

const ritualItemSchema = z.object({
  id,
  ritual_action_id: id,
  name: z.string().min(1).max(500),
  description: nullableText(),
  duration_seconds: nullableNumber,
  sort_order: z.number().int().min(0).max(10_000),
});

const ritualCompletionSchema = z.object({
  id,
  ritual_item_id: id,
  schedule_id: id.nullable(),
  occurrence_date: dateKey,
});

const actionLifeAreaSchema = z.object({ action_id: id, life_area_id: id });
const goalSchema = z.object({
  id,
  life_area_id: id,
  result_text: z.string().min(1).max(4_000),
  why_important: nullableText().optional().default(null),
  status: goalStatus,
  created_at: z.string().min(1).max(100),
  completed_at: nullableText(100),
  archived_at: nullableText(100),
  closed_on: dateKey.nullable(),
});
const reflectionSchema = z.object({
  id,
  month: dateKey,
  real_result: nullableText(),
  effective_actions: nullableText(),
  obstacles: nullableText(),
  system_change: nullableText(),
  next_experiment: nullableText(),
});
const attachmentSchema = z.object({
  id,
  action_id: id,
  type: z.enum(["video", "audio", "link"]),
  url: z.string().min(1).max(8_000),
  title: nullableText(1_000),
});

const legacySchema = z.object({
  seededFor: dateKey,
  source: z.object({
    actions: z.array(actionSchema).max(2_000),
    schedules: z.array(scheduleSchema).max(4_000),
    completions: z.array(completionSchema).max(20_000),
    ritualItems: z.array(ritualItemSchema).max(10_000),
    ritualItemCompletions: z.array(ritualCompletionSchema).max(40_000),
    actionLifeAreas: z.array(actionLifeAreaSchema).max(6_000),
  }),
  goals: z.array(goalSchema).max(2_000),
  reflections: z.array(reflectionSchema).max(1_000),
  attachments: z.array(attachmentSchema).max(5_000),
});

const actionPatchSchema = z
  .object({
    name: z.string().min(1).max(500).optional(),
    description: nullableText().optional(),
    duration_seconds: nullableNumber.optional(),
    why_important: nullableText().optional(),
    helps_with: nullableText().optional(),
    start_date: dateKey.optional(),
    end_date: dateKey.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

const schedulePatchSchema = z
  .object({
    weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
    scheduled_date: dateKey.nullable().optional(),
    start_time: z.string().regex(TIME_VALUE).nullable().optional(),
    duration_seconds: nullableNumber.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

const ritualPatchSchema = z
  .object({
    name: z.string().min(1).max(500).optional(),
    description: nullableText().optional(),
    duration_seconds: nullableNumber.optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

const actionScheduleDraftSchema = z
  .object({
    repeat_type: z.enum(["once", "weekly"]),
    scheduled_date: dateKey.nullable(),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7),
    start_time: z.string().regex(TIME_VALUE).nullable(),
    duration_seconds: nullableNumber,
  })
  .superRefine((schedule, context) => {
    if (schedule.repeat_type === "weekly") {
      if (schedule.scheduled_date !== null)
        context.addIssue({
          code: "custom",
          message: "У еженедельного расписания не может быть даты.",
        });
      if (!schedule.weekdays.length)
        context.addIssue({ code: "custom", message: "Выбери дни недели для повторения." });
      return;
    }
    if (schedule.scheduled_date === null)
      context.addIssue({ code: "custom", message: "Выбери дату действия." });
    if (schedule.weekdays.length)
      context.addIssue({
        code: "custom",
        message: "У разового действия не может быть дней недели.",
      });
  });

const actionDraftSchema = z
  .object({
    goalId: id.nullable(),
    newGoal: z
      .object({
        lifeAreaId: id,
        resultText: z.string().min(1).max(4_000),
        whyImportant: nullableText(),
      })
      .nullable()
      .optional(),
    name: z.string().min(1).max(500),
    type: actionType,
    description: nullableText(),
    durationSeconds: nullableNumber,
    whyImportant: nullableText(),
    helpsWith: nullableText(),
    startDate: dateKey,
    endDate: dateKey.nullable(),
    reminderEnabled: z.boolean(),
    reminderTime: z.string().regex(TIME_VALUE).nullable(),
    lifeAreaId: id,
    ritualItems: z
      .array(
        z.object({
          name: z.string().min(1).max(500),
          description: nullableText(),
          durationSeconds: nullableNumber.optional(),
        }),
      )
      .max(100),
    attachments: z
      .array(
        z.object({
          type: z.enum(["video", "audio", "link"]),
          url: z.string().min(1).max(8_000),
          title: nullableText(1_000),
        }),
      )
      .max(100),
    schedules: z.array(actionScheduleDraftSchema).min(1).max(100),
  })
  .superRefine((draft, context) => {
    const recurring = draft.type === "ritual" || draft.type === "regular_action";
    if (recurring && (draft.schedules.length !== 1 || draft.schedules[0]?.repeat_type !== "weekly"))
      context.addIssue({
        code: "custom",
        path: ["schedules"],
        message: "Для повторяющегося действия нужно одно еженедельное расписание.",
      });
    if (!recurring && draft.schedules.some((schedule) => schedule.repeat_type !== "once"))
      context.addIssue({
        code: "custom",
        path: ["schedules"],
        message: "Для разового действия нужны даты выполнения.",
      });
  });

const actionConfigurationDraftSchema = z.object({
  goalId: id.nullable(),
  name: z.string().min(1).max(500),
  description: nullableText(),
  durationSeconds: nullableNumber,
  whyImportant: nullableText(),
  startDate: dateKey,
  endDate: dateKey.nullable(),
  reminderEnabled: z.boolean(),
  reminderTime: z.string().regex(TIME_VALUE).nullable(),
  lifeAreaId: id,
  ritualItems: z
    .array(
      z.object({
        id: id.optional(),
        name: z.string().min(1).max(500),
        description: nullableText(),
      }),
    )
    .max(100),
  attachments: z
    .array(
      z.object({
        id: id.optional(),
        type: z.enum(["video", "audio", "link"]),
        url: z.string().min(1).max(8_000),
        title: nullableText(1_000),
      }),
    )
    .max(100),
  schedules: z
    .array(
      z.object({
        id: id.optional(),
        repeat_type: z.enum(["once", "weekly"]),
        scheduled_date: dateKey.nullable(),
        weekdays: z.array(z.number().int().min(1).max(7)).max(7),
        start_time: z.string().regex(TIME_VALUE).nullable(),
        duration_seconds: nullableNumber,
      }),
    )
    .max(100),
});

const weekKey = dateKey.refine((value) => validOccurrenceDate(value) && monday(value) === value);
const weekOperation = { week: weekKey, timezone: z.string().min(1).max(100) };
const operationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("saveReflectionSettings"),
    weekday: z.number().int().min(1).max(7),
    local_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    timezone: z.string().min(1).max(100),
    reminders_enabled: z.boolean(),
    revision: z.number().int().nonnegative(),
    endpoint: z.string().url().max(4000).optional(),
  }),
  z.object({
    type: z.literal("writeWeek"),
    ...weekOperation,
    mode: z.enum(["draft", "complete", "edit"]),
    reflectionType: z.enum(["weekly", "monthly"]).optional(),
    revision: z.number().int().nonnegative(),
    answers: reflectionSchema.omit({ id: true, month: true }),
  }),
  z.object({
    type: z.literal("planWeek"),
    ...weekOperation,
    effectiveFrom: dateKey.optional(),
    changes: z
      .array(
        z.object({
          scheduleId: id,
          weekdays: z.array(z.number().int().min(1).max(7)).max(7),
          startTime: z
            .string()
            .regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
            .nullable(),
          durationSeconds: nullableNumber,
          onlyWeek: z.boolean(),
          date: dateKey.nullable(),
          target: dateKey.nullable(),
        }),
      )
      .min(1)
      .max(100),
  }),
  z.object({
    type: z.literal("createGoal"),
    lifeAreaId: id,
    resultText: z.string().min(1).max(4_000),
    whyImportant: nullableText(),
  }),
  z.object({
    type: z.literal("updateGoal"),
    goalId: id,
    resultText: z.string().min(1).max(4_000),
    whyImportant: nullableText(),
  }),
  z.object({ type: z.literal("setGoalStatus"), goalId: id, status: goalStatus, closedOn: dateKey }),
  z.object({ type: z.literal("deleteArchivedGoal"), goalId: id }),
  z.object({ type: z.literal("createAction"), draft: actionDraftSchema }),
  z.object({
    type: z.literal("updateActionConfiguration"),
    timezone: z.string().max(100).optional(),
    actionId: id,
    draft: actionConfigurationDraftSchema,
  }),
  z.object({
    type: z.literal("updateAction"),
    actionId: id,
    patch: actionPatchSchema,
    timezone: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("addRitualItem"),
    actionId: id,
    name: z.string().min(1).max(500),
    sortOrder: z.number().int().min(0).max(10_000),
  }),
  z.object({ type: z.literal("updateRitualItem"), itemId: id, patch: ritualPatchSchema }),
  z.object({ type: z.literal("reorderRitualItems"), orderedIds: z.array(id).min(1).max(1_000) }),
  z.object({
    type: z.literal("updateSchedule"),
    scheduleId: id,
    patch: schedulePatchSchema,
    timezone: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("rescheduleOccurrence"),
    scheduleId: id,
    fromDate: dateKey,
    date: dateKey,
    startTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
      .nullable(),
    durationSeconds: nullableNumber,
  }),
  z.object({
    type: z.literal("setCompletion"),
    actionId: id,
    scheduleId: id,
    date: dateKey,
    status: z.enum(["completed", "skipped"]),
  }),
  z.object({ type: z.literal("removeCompletion"), scheduleId: id, date: dateKey }),
  z.object({
    type: z.literal("setRitualItemCompletion"),
    ritualItemId: id,
    scheduleId: id,
    date: dateKey,
    done: z.boolean(),
  }),
  z.object({
    type: z.literal("saveReflection"),
    month: z.string().regex(MONTH_KEY),
    answers: z.object({
      real_result: nullableText().optional(),
      effective_actions: nullableText().optional(),
      obstacles: nullableText().optional(),
      system_change: nullableText().optional(),
      next_experiment: nullableText().optional(),
    }),
  }),
]);

const requestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("reflectionSettings"),
    timezone: z.string().min(1).max(100),
    endpoint: z.string().url().max(4000).optional(),
  }),
  z.object({
    type: z.literal("week"),
    week: weekKey,
    timezone: z.string().min(1).max(100).optional(),
  }),
  z.object({
    type: z.literal("history"),
    offset: z.number().int().nonnegative().optional(),
    month: z
      .string()
      .regex(/^\d{4}-(?:0[1-9]|1[0-2])-01$/)
      .optional(),
  }),
  z.object({ type: z.literal("bootstrap"), seedDate: dateKey, legacy: legacySchema.optional() }),
  z.object({ type: z.literal("mutate"), operation: operationSchema }),
]);

type WorkspaceContext = { id: string; cookie?: string; initialized: boolean };

class WorkspaceRequestError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  if (cookie) headers.append("set-cookie", cookie);
  return Response.json(data, { status, headers });
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cookieValue(request: Request): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE_NAME) {
      const value = rest.join("=");
      return WORKSPACE_TOKEN.test(value) ? value : null;
    }
  }
  return null;
}

function workspaceCookie(request: Request, value: string): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`;
}

async function resolveWorkspace(
  db: D1Database,
  request: Request,
  seedDate: string,
): Promise<WorkspaceContext> {
  const existingToken = cookieValue(request);
  const workspaceId = existingToken ?? randomToken();
  const existing = await db
    .prepare("SELECT initialized_at FROM workspaces WHERE id = ?")
    .bind(workspaceId)
    .first<{ initialized_at: string | null }>();
  if (!existing) {
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO workspaces (id, seeded_for, initialized_at, imported_at, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?)",
      )
      .bind(workspaceId, seedDate, now, now)
      .run();
  }
  return {
    id: workspaceId,
    cookie: workspaceCookie(request, workspaceId),
    initialized: Boolean(existing?.initialized_at),
  };
}

function snapshotStatements(
  db: D1Database,
  workspaceId: string,
  snapshot: LegacyWorkspaceSnapshot,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (const goal of snapshot.goals) {
    statements.push(
      db
        .prepare(
          "INSERT INTO goals (id, workspace_id, life_area_id, result_text, why_important, status, created_at, completed_at, archived_at, closed_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          goal.id,
          workspaceId,
          goal.life_area_id,
          goal.result_text,
          goal.why_important,
          goal.status,
          goal.created_at,
          goal.completed_at,
          goal.archived_at,
          goal.closed_on,
        ),
    );
  }
  for (const action of snapshot.source.actions) {
    statements.push(
      db
        .prepare(
          "INSERT INTO actions (id, workspace_id, goal_id, name, type, description, duration_seconds, why_important, helps_with, start_date, end_date, archived_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          action.id,
          workspaceId,
          action.goal_id,
          action.name,
          action.type,
          action.description,
          action.duration_seconds,
          action.why_important,
          action.helps_with,
          action.start_date,
          action.end_date,
          action.archived_at,
          action.created_at,
        ),
    );
  }
  for (const relation of snapshot.source.actionLifeAreas) {
    statements.push(
      db
        .prepare(
          "INSERT INTO action_life_areas (workspace_id, action_id, life_area_id) VALUES (?, ?, ?)",
        )
        .bind(workspaceId, relation.action_id, relation.life_area_id),
    );
  }
  for (const item of snapshot.source.ritualItems) {
    statements.push(
      db
        .prepare(
          "INSERT INTO ritual_items (id, workspace_id, ritual_action_id, name, description, duration_seconds, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          item.id,
          workspaceId,
          item.ritual_action_id,
          item.name,
          item.description,
          item.duration_seconds,
          item.sort_order,
        ),
    );
  }
  for (const schedule of snapshot.source.schedules) {
    statements.push(
      db
        .prepare(
          "INSERT INTO schedules (id, workspace_id, action_id, repeat_type, scheduled_date, weekdays_json, start_time, duration_seconds, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          schedule.id,
          workspaceId,
          schedule.action_id,
          schedule.repeat_type,
          schedule.scheduled_date,
          JSON.stringify(schedule.weekdays),
          schedule.start_time,
          schedule.duration_seconds,
          schedule.status,
        ),
    );
  }
  for (const completion of snapshot.source.completions) {
    statements.push(
      db
        .prepare(
          "INSERT INTO completions (id, workspace_id, action_id, schedule_id, occurrence_date, completed_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          completion.id,
          workspaceId,
          completion.action_id,
          completion.schedule_id,
          completion.occurrence_date,
          completion.completed_at,
          completion.status,
        ),
    );
  }
  for (const completion of snapshot.source.ritualItemCompletions) {
    statements.push(
      db
        .prepare(
          "INSERT INTO ritual_item_completions (id, workspace_id, ritual_item_id, schedule_id, occurrence_date) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(
          completion.id,
          workspaceId,
          completion.ritual_item_id,
          completion.schedule_id,
          completion.occurrence_date,
        ),
    );
  }
  for (const attachment of snapshot.attachments) {
    statements.push(
      db
        .prepare(
          "INSERT INTO attachments (id, workspace_id, action_id, type, url, title) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(
          attachment.id,
          workspaceId,
          attachment.action_id,
          attachment.type,
          attachment.url,
          attachment.title,
        ),
    );
  }
  for (const reflection of snapshot.reflections) {
    statements.push(
      db
        .prepare(
          "INSERT INTO reflections (id, workspace_id, month, real_result, effective_actions, obstacles, system_change, next_experiment) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          reflection.id,
          workspaceId,
          reflection.month,
          reflection.real_result,
          reflection.effective_actions,
          reflection.obstacles,
          reflection.system_change,
          reflection.next_experiment,
        ),
    );
  }
  return statements;
}

async function initializeWorkspace(
  db: D1Database,
  workspace: WorkspaceContext,
  seedDate: string,
  legacy?: LegacyWorkspaceSnapshot,
): Promise<void> {
  if (workspace.initialized) return;
  const now = new Date().toISOString();
  const snapshot =
    legacy ??
    ({
      seededFor: seedDate,
      source: createLocalPreviewSource(seedDate),
      goals: createLocalPreviewGoals(seedDate),
      reflections: [],
      attachments: [],
    } satisfies LegacyWorkspaceSnapshot);
  const statements = snapshotStatements(db, workspace.id, snapshot);
  statements.push(
    db
      .prepare(
        "UPDATE workspaces SET seeded_for = ?, initialized_at = ?, imported_at = ?, updated_at = ? WHERE id = ? AND initialized_at IS NULL",
      )
      .bind(snapshot.seededFor, now, legacy ? now : null, now, workspace.id),
  );
  await db.batch(statements);
  workspace.initialized = true;
}

function parseWeekdays(value: string): number[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => Number.isInteger(item))
      ? (parsed as number[])
      : [];
  } catch {
    return [];
  }
}

async function readWorkspace(db: D1Database, workspaceId: string): Promise<CloudWorkspacePayload> {
  const results = await db.batch([
    db.prepare(
      "SELECT id, name, question, description, sort_order FROM life_areas ORDER BY sort_order",
    ),
    db
      .prepare(
        "SELECT id, life_area_id, result_text, why_important, status, created_at, completed_at, archived_at, closed_on FROM goals WHERE workspace_id = ? ORDER BY created_at DESC",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, goal_id, name, type, description, duration_seconds, why_important, helps_with, start_date, end_date, reminder_enabled, reminder_time, archived_at, created_at FROM actions WHERE workspace_id = ? ORDER BY created_at DESC",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, action_id, repeat_type, scheduled_date, weekdays_json, start_time, duration_seconds, status FROM schedules WHERE workspace_id = ?",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, action_id, schedule_id, occurrence_date, completed_at, status FROM completions WHERE workspace_id = ?",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, ritual_action_id, name, description, duration_seconds, sort_order FROM ritual_items WHERE workspace_id = ? AND archived_at IS NULL ORDER BY sort_order",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, ritual_item_id, schedule_id, occurrence_date FROM ritual_item_completions WHERE workspace_id = ?",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT action_id, life_area_id FROM action_life_areas WHERE workspace_id = ? ORDER BY action_id, life_area_id",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, month, real_result, effective_actions, obstacles, system_change, next_experiment FROM reflections WHERE workspace_id = ? ORDER BY month DESC",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT id, action_id, type, url, title FROM attachments WHERE workspace_id = ? AND archived_at IS NULL",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT schedule_id, original_date, target_date, start_time, duration_seconds FROM occurrence_overrides WHERE workspace_id = ?",
      )
      .bind(workspaceId),
    db
      .prepare(
        "SELECT schedule_id,effective_from,effective_until,weekdays_json,start_time,duration_seconds FROM schedule_versions WHERE workspace_id=? ORDER BY id DESC",
      )
      .bind(workspaceId),
  ]);
  const rows = (index: number): Record<string, unknown>[] =>
    (results[index]?.results ?? []) as Record<string, unknown>[];
  const schedules = rows(3).map(({ weekdays_json, ...schedule }) => ({
    ...schedule,
    weekdays: parseWeekdays(String(weekdays_json ?? "[]")),
  })) as unknown as Schedule[];
  const byId = new Map(schedules.map((s) => [s.id, s]));
  for (const row of rows(11)) {
    const entry = byId.get(String(row["schedule_id"]));
    if (entry)
      (entry.versions ??= []).push({
        effective_from: String(row["effective_from"]),
        effective_until: row["effective_until"] as string | null,
        weekdays: parseWeekdays(String(row["weekdays_json"])),
        start_time: row["start_time"] as string | null,
        duration_seconds: row["duration_seconds"] as number | null,
      });
  }
  const source: PlannerRecords = {
    actions: rows(2).map((action) => ({
      ...action,
      reminder_enabled: Boolean(action["reminder_enabled"]),
    })) as unknown as Action[],
    schedules,
    occurrenceOverrides: (results[10]?.results ?? []) as OccurrenceOverride[],
    completions: rows(4) as unknown as Completion[],
    ritualItems: rows(5) as unknown as RitualItem[],
    ritualItemCompletions: rows(6) as unknown as RitualItemCompletion[],
    actionLifeAreas: rows(7) as unknown as { action_id: string; life_area_id: string }[],
  };
  return {
    lifeAreas: rows(0) as unknown as LifeArea[],
    goals: rows(1) as unknown as Goal[],
    source,
    reflections: rows(8) as unknown as Reflection[],
    attachments: rows(9) as unknown as Attachment[],
  };
}

async function assertOwned(
  db: D1Database,
  table: "goals" | "actions" | "schedules" | "ritual_items",
  idColumn: "id",
  recordId: string,
  workspaceId: string,
): Promise<void> {
  const row = await db
    .prepare(`SELECT ${idColumn} FROM ${table} WHERE ${idColumn} = ? AND workspace_id = ?`)
    .bind(recordId, workspaceId)
    .first();
  if (!row)
    throw new WorkspaceRequestError("Запись не найдена в текущем рабочем пространстве.", 404);
}

async function ownedGoalLifeArea(
  db: D1Database,
  goalId: string,
  workspaceId: string,
): Promise<string> {
  const goal = await db
    .prepare("SELECT life_area_id FROM goals WHERE id = ? AND workspace_id = ?")
    .bind(goalId, workspaceId)
    .first<{ life_area_id: string }>();
  if (!goal)
    throw new WorkspaceRequestError("Цель не найдена в текущем рабочем пространстве.", 404);
  return goal.life_area_id;
}

function validOccurrenceDate(value: string): boolean {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function editableOccurrence(
  db: D1Database,
  workspaceId: string,
  scheduleId: string,
  date: string,
): Promise<Occurrence> {
  if (!validOccurrenceDate(date)) throw new WorkspaceRequestError("Некорректная дата.", 400);
  const workspace = await readWorkspace(db, workspaceId);
  const occurrence = occurrencesForDate(
    { ...workspace.source, goals: workspace.goals },
    date,
    "active-plan",
  ).find((item) => item.schedule.id === scheduleId);
  if (!occurrence)
    throw new WorkspaceRequestError(
      "Это появление действия больше не запланировано. Обнови страницу.",
      400,
    );
  return occurrence;
}

/** Called in the same transaction as the item write, never from client-side counts. */
function ritualCompletionStatement(
  db: D1Database,
  workspaceId: string,
  occurrence: Occurrence,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `
    INSERT INTO completions (id, workspace_id, action_id, schedule_id, occurrence_date, completed_at, status, completion_source)
    SELECT ?, ?, ?, ?, ?, CASE WHEN all_done THEN ? ELSE NULL END,
      CASE WHEN all_done THEN 'completed' ELSE 'in_progress' END, 'ritual_items'
    FROM (
      SELECT COUNT(*) > 0 AND COUNT(*) = SUM(EXISTS (
        SELECT 1 FROM ritual_item_completions c
        WHERE c.workspace_id = i.workspace_id AND c.ritual_item_id = i.id
          AND c.schedule_id = ? AND c.occurrence_date = ?
      )) AS all_done
      FROM ritual_items i WHERE i.workspace_id = ? AND i.ritual_action_id = ? AND i.archived_at IS NULL
    ) WHERE TRUE
    ON CONFLICT (workspace_id, schedule_id, occurrence_date) DO UPDATE
    -- Item progress can complete an in-progress ritual, but it never changes an
    -- explicit terminal whole-occurrence decision. Only whole-occurrence controls
    -- may reopen or change a manual completed/skipped state.
    SET completed_at = CASE WHEN completions.completion_source = 'manual'
      AND completions.status IN ('completed', 'skipped')
      THEN completions.completed_at ELSE excluded.completed_at END,
      status = CASE WHEN completions.completion_source = 'manual'
        AND completions.status IN ('completed', 'skipped')
        THEN completions.status ELSE excluded.status END,
      completion_source = CASE WHEN completions.completion_source = 'manual'
        AND completions.status IN ('completed', 'skipped')
        THEN completions.completion_source ELSE excluded.completion_source END
  `,
    )
    .bind(
      crypto.randomUUID(),
      workspaceId,
      occurrence.action.id,
      occurrence.schedule.id,
      occurrence.originalDate,
      now,
      occurrence.schedule.id,
      occurrence.originalDate,
      workspaceId,
      occurrence.action.id,
    );
}

function updateStatement(
  db: D1Database,
  table: "actions" | "schedules" | "ritual_items",
  recordId: string,
  workspaceId: string,
  patch: Record<string, unknown>,
): D1PreparedStatement {
  const entries = Object.entries(patch).map(
    ([key, value]) =>
      [
        key === "weekdays" ? "weekdays_json" : key,
        key === "weekdays" ? JSON.stringify(value) : value,
      ] as const,
  );
  const assignment = entries.map(([key]) => `${key} = ?`).join(", ");
  return db
    .prepare(`UPDATE ${table} SET ${assignment} WHERE id = ? AND workspace_id = ?`)
    .bind(...entries.map(([, value]) => value), recordId, workspaceId);
}

function versionStatement(
  db: D1Database,
  workspaceId: string,
  id: string,
  from: string,
  until: string | null,
  week: string | null,
  days: number[],
  time: string | null,
  duration: number | null,
) {
  return db
    .prepare(
      `INSERT INTO schedule_versions(workspace_id,schedule_id,effective_from,effective_until,reflection_week,weekdays_json,start_time,duration_seconds)
 VALUES (?,?,?,?,?,?,?,?)`,
    )
    .bind(workspaceId, id, from, until, week, JSON.stringify(days), time, duration);
}

async function applyWeekPlan(
  db: D1Database,
  workspaceId: string,
  week: string,
  today: string,
  changes: PlanChange[],
  effectiveFrom?: string,
) {
  const { from, end } = planRange(week, today, effectiveFrom);
  if (
    from < today ||
    from > end ||
    !validOccurrenceDate(from) ||
    new Set(changes.map((c) => c.scheduleId)).size !== changes.length
  )
    throw new WorkspaceRequestError("Проверь период и выбранные действия.", 400);
  const data = await readWorkspace(db, workspaceId);
  const source = { ...data.source, goals: data.goals };
  const upcoming = upcomingSchedules(source, from, end);
  const statements = changes.map((change) => {
    const { scheduleId, weekdays, startTime, durationSeconds, date, target } = change;
    const item = upcoming.get(scheduleId);
    if (!item) throw new WorkspaceRequestError("Действие больше не доступно на этой неделе.", 400);
    if (item.schedule.repeat_type === "weekly") {
      if (!weekdays.length || date || target || new Set(weekdays).size !== weekdays.length)
        throw new WorkspaceRequestError("Проверь дни недели.", 400);
      return versionStatement(
        db,
        workspaceId,
        scheduleId,
        from,
        change.onlyWeek ? end : null,
        week,
        weekdays,
        startTime,
        durationSeconds,
      );
    }
    if (
      !target ||
      !validOccurrenceDate(target) ||
      date !== item.date ||
      target < from ||
      target > end ||
      target < item.action.start_date ||
      (item.action.end_date && target > item.action.end_date) ||
      source.completions.some((c) => c.schedule_id === scheduleId && c.status !== "in_progress") ||
      occurrencesForDate(source, target, "history").some(
        (o) => o.action.id === item.action.id && o.schedule.id !== scheduleId,
      )
    )
      throw new WorkspaceRequestError(
        "Выбери свободную дату в пределах выбранного периода и срока действия.",
        400,
      );
    return (
      db
        .prepare(
          `INSERT INTO occurrence_overrides(workspace_id,schedule_id,original_date,target_date,start_time,duration_seconds)
     VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,schedule_id,original_date) DO UPDATE SET
     target_date=excluded.target_date,start_time=excluded.start_time,duration_seconds=excluded.duration_seconds`,
        )
        // Legacy overrides use NULL to inherit the Action duration. Zero explicitly clears it.
        .bind(
          workspaceId,
          scheduleId,
          item.originalDate,
          target,
          startTime,
          durationSeconds ?? (item.action.duration_seconds ? 0 : null),
        )
    );
  });
  const destinations = changes.flatMap((c) =>
    c.target ? [JSON.stringify([upcoming.get(c.scheduleId)?.action.id, c.target])] : [],
  );
  if (new Set(destinations).size !== destinations.length)
    throw new WorkspaceRequestError("Для одного действия выбери разные даты.", 400);
  await db.batch(statements);
  return null;
}

function localToday(timezone: string) {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    throw new WorkspaceRequestError("Не удалось определить часовой пояс.", 400);
  }
}

async function readWeek(db: D1Database, workspaceId: string, week: string) {
  const row = await db
    .prepare(
      `SELECT id,week_start,week_end,status,real_result,effective_actions,obstacles,system_change,next_experiment,
 created_at,updated_at,completed_at,revision,facts_snapshot_json,reflection_type,month_start,reflection_timezone,facts_finalized_at,planned_date FROM weekly_reflections WHERE workspace_id=? AND week_start=?`,
    )
    .bind(workspaceId, week)
    .first<WeeklyReflection & { facts_snapshot_json: string | null }>();
  if (!row) return null;
  const { facts_snapshot_json, ...entry } = row;
  return {
    ...entry,
    facts: facts_snapshot_json
      ? (JSON.parse(facts_snapshot_json) as WeeklyReflection["facts"])
      : null,
  };
}

async function readPreviousExperiment(
  db: D1Database,
  workspaceId: string,
  week: string,
  plannedDate: string,
): Promise<PreviousExperiment | null> {
  // Choose the latest completed earlier cycle before inspecting its answer.
  // A blank answer must not revive an older, potentially obsolete experiment.
  const previous = await db
    .prepare(
      `SELECT period,reflection_type,month_start,next_experiment FROM (
        SELECT week_start period,reflection_type,month_start,next_experiment,
          coalesce(planned_date,week_end) ending
        FROM weekly_reflections WHERE workspace_id=? AND status='completed' AND week_start<?
          AND coalesce(planned_date,week_end)<?
        UNION ALL
        SELECT month,'monthly',month,next_experiment,date(month,'+1 month','-1 day')
        FROM reflections WHERE workspace_id=? AND date(month,'+1 month','-1 day')<?
      ) ORDER BY ending DESC,period DESC LIMIT 1`,
    )
    .bind(workspaceId, week, plannedDate, workspaceId, plannedDate)
    .first<Omit<PreviousExperiment, "next_experiment"> & { next_experiment: string | null }>();
  const experiment = previous?.next_experiment?.trim();
  return previous && experiment ? { ...previous, next_experiment: experiment } : null;
}

async function hasLegacyMonth(db: D1Database, workspaceId: string, month: string) {
  return Boolean(
    await db
      .prepare("SELECT 1 FROM reflections WHERE workspace_id=? AND month=?")
      .bind(workspaceId, month)
      .first(),
  );
}

async function readMonthlyFacts(db: D1Database, workspaceId: string, month: string, today: string) {
  const [data, history] = await Promise.all([
    readWorkspace(db, workspaceId),
    db
      .prepare(
        `SELECT effective_until,configuration_json FROM reflection_action_history
      WHERE workspace_id=? AND effective_until>? ORDER BY effective_until,id`,
      )
      .bind(workspaceId, month)
      .all<{ effective_until: string; configuration_json: string }>(),
  ]);
  return monthlyFacts(
    { ...data.source, goals: data.goals },
    history.results.map((row) => ({
      ...(JSON.parse(row.configuration_json) as Omit<HistoricalAction, "effective_until">),
      effective_until: row.effective_until,
    })),
    month,
    today,
  );
}

/** Finalize before a later mutation can change the facts of a closed month.
 * Only the snapshot is updated, so a concurrent text edit keeps its revision. */
async function finalizeMonthlyReflections(db: D1Database, workspaceId: string) {
  const rows = await db
    .prepare(
      `SELECT week_start,month_start,reflection_timezone FROM weekly_reflections
    WHERE workspace_id=? AND reflection_type='monthly' AND status='completed'
    AND facts_finalized_at IS NULL`,
    )
    .bind(workspaceId)
    .all<{ week_start: string; month_start: string; reflection_timezone: string }>();
  for (const row of rows.results) {
    const today = localToday(row.reflection_timezone);
    if (today <= monthEnd(row.month_start)) continue;
    const facts = await readMonthlyFacts(db, workspaceId, row.month_start, today);
    await db
      .prepare(
        `UPDATE weekly_reflections SET facts_snapshot_json=?,facts_finalized_at=?
      WHERE workspace_id=? AND week_start=? AND facts_finalized_at IS NULL AND status='completed'`,
      )
      .bind(JSON.stringify(facts), new Date().toISOString(), workspaceId, row.week_start)
      .run();
  }
}

function historicalActionStatements(
  db: D1Database,
  workspaceId: string,
  data: CloudWorkspacePayload,
  day: string,
  actionIds: Set<string>,
) {
  return data.source.actions
    .filter((action) => actionIds.has(action.id))
    .map((action) =>
      db
        .prepare(
          `INSERT INTO reflection_action_history(workspace_id,action_id,effective_until,configuration_json) VALUES(?,?,?,?)`,
        )
        .bind(
          workspaceId,
          action.id,
          day,
          JSON.stringify({
            action,
            goal: data.goals.find((goal) => goal.id === action.goal_id) ?? null,
            schedules: data.source.schedules.filter((schedule) => schedule.action_id === action.id),
          }),
        ),
    );
}

async function mutate(
  db: D1Database,
  workspaceId: string,
  operation: z.infer<typeof operationSchema>,
): Promise<unknown> {
  const now = new Date().toISOString();
  switch (operation.type) {
    case "saveReflectionSettings": {
      localToday(operation.timezone);
      const context = await readReflectionContext(db, workspaceId, operation.timezone);
      if (context.settings.revision !== operation.revision)
        throw new WorkspaceRequestError("Настройки изменились. Обнови страницу.", 409);
      if (
        operation.reminders_enabled &&
        (!context.settings.reminders_enabled || operation.endpoint)
      ) {
        const subscription =
          operation.endpoint &&
          (await db
            .prepare("SELECT 1 FROM push_subscriptions WHERE workspace_id=? AND endpoint=?")
            .bind(workspaceId, operation.endpoint)
            .first());
        if (!subscription)
          throw new WorkspaceRequestError("Сначала подключи уведомления на этом устройстве.", 400);
      }
      const updated = applyReflectionSettings(context, {
        ...context.settings,
        weekday: operation.weekday,
        local_time: operation.local_time,
        timezone: operation.timezone,
        reminders_enabled: operation.reminders_enabled,
      });
      const settings = updated.settings;
      const statements = [
        db
          .prepare(
            `INSERT INTO reflection_settings(workspace_id,weekday,local_time,timezone,reminders_enabled,effective_week,revision,updated_at)
          VALUES(?,?,?,?,?,?,1,?) ON CONFLICT(workspace_id) DO UPDATE SET weekday=excluded.weekday,local_time=excluded.local_time,
          timezone=excluded.timezone,reminders_enabled=excluded.reminders_enabled,effective_week=excluded.effective_week,revision=reflection_settings.revision+1,updated_at=excluded.updated_at
          WHERE reflection_settings.revision=?`,
          )
          .bind(
            workspaceId,
            settings.weekday,
            settings.local_time,
            settings.timezone,
            Number(settings.reminders_enabled),
            settings.effective_week,
            now,
            operation.revision,
          ),
      ];
      if (operation.reminders_enabled && operation.endpoint) {
        statements.push(
          db
            .prepare(
              `UPDATE push_subscriptions SET reflection_enabled=1 WHERE workspace_id=? AND endpoint=?
          AND EXISTS(SELECT 1 FROM reflection_settings WHERE workspace_id=? AND revision=? AND updated_at=?)`,
            )
            .bind(workspaceId, operation.endpoint, workspaceId, operation.revision + 1, now),
        );
      }
      if (context.settings.weekday !== settings.weekday) {
        const row = updated.history[0];
        if (row) {
          statements.push(
            db
              .prepare(
                "DELETE FROM reflection_schedule_history WHERE workspace_id=? AND effective_week>=? AND EXISTS(SELECT 1 FROM reflection_settings WHERE workspace_id=? AND revision=? AND updated_at=?)",
              )
              .bind(workspaceId, row.effective_week, workspaceId, operation.revision + 1, now),
          );
          statements.push(
            db
              .prepare(
                `INSERT INTO reflection_schedule_history(workspace_id,effective_week,weekday)
            SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM reflection_settings WHERE workspace_id=? AND revision=? AND updated_at=?)`,
              )
              .bind(
                workspaceId,
                row.effective_week,
                row.weekday,
                workspaceId,
                operation.revision + 1,
                now,
              ),
          );
        }
      }
      const result = await db.batch(statements);
      if (!result[0]?.meta.changes)
        throw new WorkspaceRequestError("Настройки изменились. Обнови страницу.", 409);
      return readReflectionContext(db, workspaceId, operation.timezone);
    }
    case "writeWeek": {
      const { week, mode, answers, revision } = operation;
      const today = localToday(operation.timezone);
      if (week > today) throw new WorkspaceRequestError("Эта неделя ещё не началась.", 400);
      const existing = await readWeek(db, workspaceId, week);
      const context = await readReflectionContext(db, workspaceId, operation.timezone);
      const cycle = cycleForWeek(context, week);
      if (
        !existing &&
        operation.reflectionType === "monthly" &&
        cycle.reflection_type !== "monthly"
      )
        throw new WorkspaceRequestError("Период рефлексии изменился. Обнови страницу.", 409);
      const period =
        existing ??
        (operation.reflectionType === "weekly"
          ? ({ reflection_type: "weekly", month_start: null } as const)
          : cycle);
      if (
        !existing &&
        period.month_start &&
        (await hasLegacyMonth(db, workspaceId, period.month_start))
      )
        throw new WorkspaceRequestError("Итоги этого месяца уже сохранены в истории.", 409);
      const timezone = existing?.reflection_timezone ?? operation.timezone;
      const monthToday = localToday(timezone);
      const values = [
        answers.real_result,
        answers.effective_actions,
        answers.obstacles,
        answers.system_change,
        answers.next_experiment,
      ];
      let snapshot: string | null = null;
      if (mode === "complete") {
        if (period.month_start) {
          snapshot = JSON.stringify(
            await readMonthlyFacts(db, workspaceId, period.month_start, monthToday),
          );
        } else {
          const data = await readWorkspace(db, workspaceId);
          snapshot = JSON.stringify(weekFacts({ ...data.source, goals: data.goals }, week, today));
        }
      }
      const finalizedAt =
        mode === "complete" && (!period.month_start || monthToday > monthEnd(period.month_start))
          ? now
          : null;
      // Only the draft -> completed transition freezes results. Later edits change text only.
      const result =
        revision === 0 && mode !== "edit"
          ? await db
              .prepare(
                `INSERT INTO weekly_reflections
        (id,workspace_id,week_start,week_end,status,real_result,effective_actions,obstacles,system_change,next_experiment,
        created_at,updated_at,completed_at,facts_snapshot_json,reflection_type,month_start,reflection_timezone,facts_finalized_at,planned_date)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
              )
              .bind(
                crypto.randomUUID(),
                workspaceId,
                week,
                shiftDay(week, 6),
                mode === "complete" ? "completed" : "draft",
                ...values,
                now,
                now,
                snapshot ? now : null,
                snapshot,
                period.reflection_type,
                period.month_start,
                timezone,
                finalizedAt,
                cycle.planned_date,
              )
              .run()
          : await db
              .prepare(
                `UPDATE weekly_reflections SET real_result=?,effective_actions=?,obstacles=?,system_change=?,next_experiment=?,
        updated_at=?,revision=revision+1,status=?,completed_at=COALESCE(completed_at,?),facts_snapshot_json=COALESCE(facts_snapshot_json,?),
        facts_finalized_at=COALESCE(facts_finalized_at,?)
        WHERE workspace_id=? AND week_start=? AND revision=? AND status=?`,
              )
              .bind(
                ...values,
                now,
                mode === "draft" ? "draft" : "completed",
                snapshot ? now : null,
                snapshot,
                finalizedAt,
                workspaceId,
                week,
                revision,
                mode === "edit" ? "completed" : "draft",
              )
              .run();
      if (!result.meta.changes)
        throw new WorkspaceRequestError(
          "Запись изменилась. Обнови страницу перед сохранением.",
          409,
        );
      return { revision: revision + 1 };
    }
    case "planWeek": {
      const entry = await readWeek(db, workspaceId, operation.week);
      if (entry?.status !== "completed")
        throw new WorkspaceRequestError("Сначала сохрани рефлексию.", 400);
      return applyWeekPlan(
        db,
        workspaceId,
        operation.week,
        localToday(operation.timezone),
        operation.changes,
        operation.effectiveFrom,
      );
    }
    case "deleteArchivedGoal": {
      await assertOwned(db, "goals", "id", operation.goalId, workspaceId);
      if (!(await deleteArchivedGoalData(db, workspaceId, operation.goalId)))
        throw new WorkspaceRequestError(
          "Удаление остановлено: цель активна или её история связана с другими действиями.",
          400,
        );
      return null;
    }
    case "createGoal": {
      const goal: Goal = {
        id: crypto.randomUUID(),
        life_area_id: operation.lifeAreaId,
        result_text: operation.resultText.trim(),
        why_important: operation.whyImportant,
        status: "active",
        created_at: now,
        completed_at: null,
        archived_at: null,
        closed_on: null,
      };
      await db
        .prepare(
          "INSERT INTO goals (id, workspace_id, life_area_id, result_text, why_important, status, created_at, completed_at, archived_at, closed_on) VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, NULL, NULL)",
        )
        .bind(
          goal.id,
          workspaceId,
          goal.life_area_id,
          goal.result_text,
          goal.why_important,
          goal.created_at,
        )
        .run();
      return goal;
    }
    case "updateGoal":
      await assertOwned(db, "goals", "id", operation.goalId, workspaceId);
      await db
        .prepare(
          "UPDATE goals SET result_text = ?, why_important = ? WHERE id = ? AND workspace_id = ?",
        )
        .bind(operation.resultText.trim(), operation.whyImportant, operation.goalId, workspaceId)
        .run();
      return null;
    case "setGoalStatus":
      await assertOwned(db, "goals", "id", operation.goalId, workspaceId);
      {
        const data = await readWorkspace(db, workspaceId);
        await db.batch([
          ...historicalActionStatements(
            db,
            workspaceId,
            data,
            operation.closedOn,
            new Set(
              data.source.actions.filter((a) => a.goal_id === operation.goalId).map((a) => a.id),
            ),
          ),
          db
            .prepare(
              "UPDATE goals SET status = ?, completed_at = ?, archived_at = ?, closed_on = ? WHERE id = ? AND workspace_id = ?",
            )
            .bind(
              operation.status,
              operation.status === "completed" ? now : null,
              operation.status === "active" ? null : now,
              operation.status === "active" ? null : operation.closedOn,
              operation.goalId,
              workspaceId,
            ),
        ]);
      }
      return null;
    case "createAction": {
      const draft = operation.draft;
      const goal: Goal | undefined =
        !draft.goalId && draft.newGoal
          ? {
              id: crypto.randomUUID(),
              life_area_id: draft.newGoal.lifeAreaId,
              result_text: draft.newGoal.resultText.trim(),
              why_important: draft.newGoal.whyImportant,
              status: "active",
              created_at: now,
              completed_at: null,
              archived_at: null,
              closed_on: null,
            }
          : undefined;
      if (draft.goalId) {
        const goalLifeAreaId = await ownedGoalLifeArea(db, draft.goalId, workspaceId);
        if (goalLifeAreaId !== draft.lifeAreaId)
          throw new WorkspaceRequestError("Цель должна принадлежать выбранной сфере жизни.", 400);
      }
      if (draft.newGoal && draft.newGoal.lifeAreaId !== draft.lifeAreaId)
        throw new WorkspaceRequestError(
          "Новая цель должна принадлежать выбранной сфере жизни.",
          400,
        );
      if (draft.endDate && draft.endDate < draft.startDate)
        throw new WorkspaceRequestError("Дата завершения не может быть раньше даты начала.", 400);
      const action: Action = {
        id: crypto.randomUUID(),
        goal_id: draft.goalId ?? goal?.id ?? null,
        name: draft.name.trim(),
        type: draft.type,
        description: draft.description,
        duration_seconds: draft.durationSeconds,
        why_important: draft.whyImportant,
        helps_with: draft.helpsWith,
        start_date: draft.startDate,
        end_date: draft.endDate,
        reminder_enabled: draft.reminderEnabled,
        reminder_time: draft.reminderEnabled ? draft.reminderTime : null,
        archived_at: null,
        created_at: now,
      };
      const statements: D1PreparedStatement[] = [];
      if (goal) {
        statements.push(
          db
            .prepare(
              "INSERT INTO goals (id, workspace_id, life_area_id, result_text, why_important, status, created_at, completed_at, archived_at, closed_on) VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, NULL, NULL)",
            )
            .bind(
              goal.id,
              workspaceId,
              goal.life_area_id,
              goal.result_text,
              goal.why_important,
              goal.created_at,
            ),
        );
      }
      statements.push(
        db
          .prepare(
            "INSERT INTO actions (id, workspace_id, goal_id, name, type, description, duration_seconds, why_important, helps_with, start_date, end_date, reminder_enabled, reminder_time, archived_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)",
          )
          .bind(
            action.id,
            workspaceId,
            action.goal_id,
            action.name,
            action.type,
            action.description,
            action.duration_seconds,
            action.why_important,
            action.helps_with,
            action.start_date,
            action.end_date,
            action.reminder_enabled ? 1 : 0,
            action.reminder_time,
            action.created_at,
          ),
      );
      statements.push(
        db
          .prepare(
            "INSERT INTO action_life_areas (workspace_id, action_id, life_area_id) VALUES (?, ?, ?)",
          )
          .bind(workspaceId, action.id, draft.lifeAreaId),
      );
      draft.ritualItems.forEach((item, index) => {
        statements.push(
          db
            .prepare(
              "INSERT INTO ritual_items (id, workspace_id, ritual_action_id, name, description, duration_seconds, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(
              crypto.randomUUID(),
              workspaceId,
              action.id,
              item.name.trim(),
              item.description,
              item.durationSeconds ?? null,
              index,
            ),
        );
      });
      for (const attachment of draft.attachments) {
        statements.push(
          db
            .prepare(
              "INSERT INTO attachments (id, workspace_id, action_id, type, url, title) VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(
              crypto.randomUUID(),
              workspaceId,
              action.id,
              attachment.type,
              attachment.url.trim(),
              attachment.title,
            ),
        );
      }
      for (const schedule of draft.schedules) {
        statements.push(
          db
            .prepare(
              "INSERT INTO schedules (id, workspace_id, action_id, repeat_type, scheduled_date, weekdays_json, start_time, duration_seconds, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned')",
            )
            .bind(
              crypto.randomUUID(),
              workspaceId,
              action.id,
              schedule.repeat_type,
              schedule.scheduled_date,
              JSON.stringify(schedule.weekdays),
              schedule.start_time,
              schedule.duration_seconds,
            ),
        );
      }
      await db.batch(statements);
      return action;
    }
    case "updateActionConfiguration": {
      await assertOwned(db, "actions", "id", operation.actionId, workspaceId);
      const draft = operation.draft;
      if (draft.goalId) {
        const goalLifeAreaId = await ownedGoalLifeArea(db, draft.goalId, workspaceId);
        if (goalLifeAreaId !== draft.lifeAreaId)
          throw new WorkspaceRequestError("Цель должна принадлежать выбранной сфере жизни.", 400);
      }
      if (draft.endDate && draft.endDate < draft.startDate)
        throw new WorkspaceRequestError("Дата завершения не может быть раньше даты начала.", 400);
      const [ritualRows, attachmentRows, scheduleRows] = await Promise.all([
        db
          .prepare(
            "SELECT id FROM ritual_items WHERE workspace_id = ? AND ritual_action_id = ? AND archived_at IS NULL",
          )
          .bind(workspaceId, operation.actionId)
          .all<{ id: string }>(),
        db
          .prepare(
            "SELECT id FROM attachments WHERE workspace_id = ? AND action_id = ? AND archived_at IS NULL",
          )
          .bind(workspaceId, operation.actionId)
          .all<{ id: string }>(),
        db
          .prepare(
            `SELECT s.id, EXISTS(SELECT 1 FROM schedule_versions v WHERE v.workspace_id=s.workspace_id AND v.schedule_id=s.id) versioned
             FROM schedules s WHERE s.workspace_id = ? AND s.action_id = ? AND s.status = 'planned'`,
          )
          .bind(workspaceId, operation.actionId)
          .all<{ id: string; versioned: number }>(),
      ]);
      const ritualIds = new Set(ritualRows.results.map((row) => row.id));
      const attachmentIds = new Set(attachmentRows.results.map((row) => row.id));
      const scheduleIds = new Set(scheduleRows.results.map((row) => row.id));
      const requestedRitualIds = new Set(
        draft.ritualItems.flatMap((item) => (item.id ? [item.id] : [])),
      );
      const requestedAttachmentIds = new Set(
        draft.attachments.flatMap((item) => (item.id ? [item.id] : [])),
      );
      const requestedScheduleIds = new Set(
        draft.schedules.flatMap((item) => (item.id ? [item.id] : [])),
      );

      if ([...requestedRitualIds].some((itemId) => !ritualIds.has(itemId)))
        throw new WorkspaceRequestError("Пункт ритуала не принадлежит действию.", 400);
      if ([...requestedAttachmentIds].some((itemId) => !attachmentIds.has(itemId)))
        throw new WorkspaceRequestError("Материал не принадлежит действию.", 400);
      if ([...requestedScheduleIds].some((itemId) => !scheduleIds.has(itemId)))
        throw new WorkspaceRequestError("Расписание не принадлежит действию.", 400);

      const previousData = await readWorkspace(db, workspaceId);
      const statements: D1PreparedStatement[] = [
        ...historicalActionStatements(
          db,
          workspaceId,
          previousData,
          localToday(operation.timezone ?? "UTC"),
          new Set([operation.actionId]),
        ),
        db
          .prepare(
            "UPDATE actions SET goal_id = ?, name = ?, description = ?, duration_seconds = ?, why_important = ?, start_date = ?, end_date = ?, reminder_enabled = ?, reminder_time = ? WHERE id = ? AND workspace_id = ?",
          )
          .bind(
            draft.goalId,
            draft.name.trim(),
            draft.description,
            draft.durationSeconds,
            draft.whyImportant,
            draft.startDate,
            draft.endDate,
            draft.reminderEnabled ? 1 : 0,
            draft.reminderEnabled ? draft.reminderTime : null,
            operation.actionId,
            workspaceId,
          ),
        db
          .prepare("DELETE FROM action_life_areas WHERE workspace_id = ? AND action_id = ?")
          .bind(workspaceId, operation.actionId),
      ];

      statements.push(
        db
          .prepare(
            "INSERT INTO action_life_areas (workspace_id, action_id, life_area_id) VALUES (?, ?, ?)",
          )
          .bind(workspaceId, operation.actionId, draft.lifeAreaId),
      );

      draft.ritualItems.forEach((item, index) => {
        if (item.id) {
          statements.push(
            db
              .prepare(
                "UPDATE ritual_items SET name = ?, description = ?, sort_order = ?, archived_at = NULL WHERE id = ? AND workspace_id = ? AND ritual_action_id = ?",
              )
              .bind(
                item.name.trim(),
                item.description,
                index,
                item.id,
                workspaceId,
                operation.actionId,
              ),
          );
        } else {
          statements.push(
            db
              .prepare(
                "INSERT INTO ritual_items (id, workspace_id, ritual_action_id, name, description, duration_seconds, sort_order, archived_at) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL)",
              )
              .bind(
                crypto.randomUUID(),
                workspaceId,
                operation.actionId,
                item.name.trim(),
                item.description,
                index,
              ),
          );
        }
      });
      for (const itemId of ritualIds) {
        if (!requestedRitualIds.has(itemId)) {
          statements.push(
            db
              .prepare(
                "UPDATE ritual_items SET archived_at = ? WHERE id = ? AND workspace_id = ? AND ritual_action_id = ?",
              )
              .bind(now, itemId, workspaceId, operation.actionId),
          );
        }
      }

      for (const attachment of draft.attachments) {
        if (attachment.id) {
          statements.push(
            db
              .prepare(
                "UPDATE attachments SET type = ?, url = ?, title = ?, archived_at = NULL WHERE id = ? AND workspace_id = ? AND action_id = ?",
              )
              .bind(
                attachment.type,
                attachment.url.trim(),
                attachment.title,
                attachment.id,
                workspaceId,
                operation.actionId,
              ),
          );
        } else {
          statements.push(
            db
              .prepare(
                "INSERT INTO attachments (id, workspace_id, action_id, type, url, title, archived_at) VALUES (?, ?, ?, ?, ?, ?, NULL)",
              )
              .bind(
                crypto.randomUUID(),
                workspaceId,
                operation.actionId,
                attachment.type,
                attachment.url.trim(),
                attachment.title,
              ),
          );
        }
      }
      for (const attachmentId of attachmentIds) {
        if (!requestedAttachmentIds.has(attachmentId)) {
          statements.push(
            db
              .prepare(
                "UPDATE attachments SET archived_at = ? WHERE id = ? AND workspace_id = ? AND action_id = ?",
              )
              .bind(now, attachmentId, workspaceId, operation.actionId),
          );
        }
      }

      for (const schedule of draft.schedules) {
        if (schedule.id) {
          if (schedule.repeat_type === "weekly") {
            if (scheduleRows.results.some((row) => row.id === schedule.id && row.versioned)) {
              const day = localToday(operation.timezone ?? "UTC");
              const current = previousData.source.schedules.find((s) => s.id === schedule.id);
              if (!current) throw new WorkspaceRequestError("Расписание не найдено.", 404);
              const active = scheduleOn(current, day);
              if (
                active.start_time !== schedule.start_time ||
                active.duration_seconds !== schedule.duration_seconds ||
                JSON.stringify(active.weekdays) !== JSON.stringify(schedule.weekdays)
              ) {
                statements.push(
                  versionStatement(
                    db,
                    workspaceId,
                    schedule.id,
                    day,
                    null,
                    null,
                    schedule.weekdays,
                    schedule.start_time,
                    schedule.duration_seconds,
                  ),
                );
              }
              continue;
            }
          }
          // A moved once-only schedule still has one stable occurrence identity.
          // The edit form displays its effective date; edit the override, not that identity.
          if (schedule.repeat_type === "once") {
            if (!schedule.scheduled_date || !validOccurrenceDate(schedule.scheduled_date))
              throw new WorkspaceRequestError("Укажи дату расписания.", 400);
            statements.push(
              db
                .prepare(
                  "UPDATE occurrence_overrides SET target_date = ?, start_time = ?, duration_seconds = ? WHERE workspace_id = ? AND schedule_id = ?",
                )
                .bind(
                  schedule.scheduled_date,
                  schedule.start_time,
                  schedule.duration_seconds,
                  workspaceId,
                  schedule.id,
                ),
            );
          }
          statements.push(
            db
              .prepare(
                "UPDATE schedules SET repeat_type = ?, scheduled_date = CASE WHEN ? = 'once' THEN COALESCE((SELECT original_date FROM occurrence_overrides WHERE workspace_id = ? AND schedule_id = ? LIMIT 1), ?) ELSE ? END, weekdays_json = ?, start_time = ?, duration_seconds = ?, status = 'planned' WHERE id = ? AND workspace_id = ? AND action_id = ?",
              )
              .bind(
                schedule.repeat_type,
                schedule.repeat_type,
                workspaceId,
                schedule.id,
                schedule.scheduled_date,
                schedule.scheduled_date,
                JSON.stringify(schedule.weekdays),
                schedule.start_time,
                schedule.duration_seconds,
                schedule.id,
                workspaceId,
                operation.actionId,
              ),
          );
        } else {
          statements.push(
            db
              .prepare(
                "INSERT INTO schedules (id, workspace_id, action_id, repeat_type, scheduled_date, weekdays_json, start_time, duration_seconds, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned')",
              )
              .bind(
                crypto.randomUUID(),
                workspaceId,
                operation.actionId,
                schedule.repeat_type,
                schedule.scheduled_date,
                JSON.stringify(schedule.weekdays),
                schedule.start_time,
                schedule.duration_seconds,
              ),
          );
        }
      }
      for (const scheduleId of scheduleIds) {
        if (!requestedScheduleIds.has(scheduleId)) {
          statements.push(
            db
              .prepare(
                "UPDATE schedules SET status = 'cancelled' WHERE id = ? AND workspace_id = ? AND action_id = ?",
              )
              .bind(scheduleId, workspaceId, operation.actionId),
          );
        }
      }

      await db.batch(statements);
      return null;
    }
    case "updateAction":
      await assertOwned(db, "actions", "id", operation.actionId, workspaceId);
      await db.batch([
        ...historicalActionStatements(
          db,
          workspaceId,
          await readWorkspace(db, workspaceId),
          localToday(operation.timezone ?? "UTC"),
          new Set([operation.actionId]),
        ),
        updateStatement(db, "actions", operation.actionId, workspaceId, operation.patch),
      ]);
      return null;
    case "addRitualItem":
      await assertOwned(db, "actions", "id", operation.actionId, workspaceId);
      await db
        .prepare(
          "INSERT INTO ritual_items (id, workspace_id, ritual_action_id, name, description, duration_seconds, sort_order) VALUES (?, ?, ?, ?, NULL, NULL, ?)",
        )
        .bind(
          crypto.randomUUID(),
          workspaceId,
          operation.actionId,
          operation.name.trim(),
          operation.sortOrder,
        )
        .run();
      return null;
    case "updateRitualItem":
      await assertOwned(db, "ritual_items", "id", operation.itemId, workspaceId);
      await updateStatement(
        db,
        "ritual_items",
        operation.itemId,
        workspaceId,
        operation.patch,
      ).run();
      return null;
    case "reorderRitualItems": {
      const rows = await db
        .prepare(
          `SELECT id FROM ritual_items WHERE workspace_id = ? AND id IN (${operation.orderedIds.map(() => "?").join(",")})`,
        )
        .bind(workspaceId, ...operation.orderedIds)
        .all<{ id: string }>();
      if (rows.results.length !== new Set(operation.orderedIds).size)
        throw new WorkspaceRequestError(
          "Не все пункты принадлежат текущему рабочему пространству.",
          400,
        );
      await db.batch(
        operation.orderedIds.map((itemId, index) =>
          db
            .prepare("UPDATE ritual_items SET sort_order = ? WHERE id = ? AND workspace_id = ?")
            .bind(index, itemId, workspaceId),
        ),
      );
      return null;
    }
    case "updateSchedule":
      await assertOwned(db, "schedules", "id", operation.scheduleId, workspaceId);
      {
        const data = await readWorkspace(db, workspaceId);
        const schedule = data.source.schedules.find((s) => s.id === operation.scheduleId);
        await db.batch([
          ...historicalActionStatements(
            db,
            workspaceId,
            data,
            localToday(operation.timezone ?? "UTC"),
            new Set(schedule ? [schedule.action_id] : []),
          ),
          updateStatement(db, "schedules", operation.scheduleId, workspaceId, operation.patch),
        ]);
      }
      return null;
    case "rescheduleOccurrence": {
      const occurrence = await editableOccurrence(
        db,
        workspaceId,
        operation.scheduleId,
        operation.fromDate,
      );
      if (
        !validOccurrenceDate(operation.date) ||
        operation.date < occurrence.action.start_date ||
        (occurrence.action.end_date && operation.date > occurrence.action.end_date)
      )
        throw new WorkspaceRequestError("Дата переноса должна быть в периоде действия.", 400);
      // Guard the destination inside the write, including unmodified weekly occurrences.
      // The unique index is a second guard for simultaneous moves to the same date.
      const result = await db
        .prepare(
          `
        INSERT INTO occurrence_overrides (workspace_id, schedule_id, original_date, target_date, start_time, duration_seconds)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM occurrence_overrides WHERE workspace_id = ? AND schedule_id = ?
            AND target_date = ? AND original_date <> ?
        ) AND (? = ? OR NOT EXISTS (
          SELECT 1 FROM schedules s WHERE s.workspace_id = ? AND s.id = ? AND s.status = 'planned'
            AND ((s.repeat_type = 'once' AND s.scheduled_date = ?) OR
              (s.repeat_type = 'weekly' AND EXISTS (
                SELECT 1 FROM json_each(COALESCE((SELECT v.weekdays_json FROM schedule_versions v
                 WHERE v.workspace_id=s.workspace_id AND v.schedule_id=s.id AND v.effective_from<=?
                 AND (v.effective_until IS NULL OR v.effective_until>=?) ORDER BY v.id DESC LIMIT 1),s.weekdays_json))
                 WHERE value = ((CAST(strftime('%w', ?) AS INTEGER) + 6) % 7) + 1
              )))
            AND NOT EXISTS (SELECT 1 FROM occurrence_overrides o WHERE o.workspace_id = s.workspace_id
              AND o.schedule_id = s.id AND o.original_date = ? AND o.target_date <> ?)
        ))
        ON CONFLICT (workspace_id, schedule_id, original_date) DO UPDATE
          SET target_date = excluded.target_date, start_time = excluded.start_time, duration_seconds = excluded.duration_seconds
      `,
        )
        .bind(
          workspaceId,
          operation.scheduleId,
          occurrence.originalDate,
          operation.date,
          operation.startTime,
          operation.durationSeconds,
          workspaceId,
          operation.scheduleId,
          operation.date,
          occurrence.originalDate,
          operation.date,
          occurrence.originalDate,
          workspaceId,
          operation.scheduleId,
          operation.date,
          operation.date,
          operation.date,
          operation.date,
          operation.date,
          operation.date,
        )
        .run();
      if (!result.meta.changes)
        throw new WorkspaceRequestError(
          "На эту дату уже запланировано это действие. Выбери другую дату.",
          400,
        );
      return null;
    }
    case "setCompletion": {
      const occurrence = await editableOccurrence(
        db,
        workspaceId,
        operation.scheduleId,
        operation.date,
      );
      if (occurrence.action.id !== operation.actionId)
        throw new WorkspaceRequestError("Расписание не принадлежит выбранному действию.", 400);
      await db
        .prepare(
          "INSERT INTO completions (id, workspace_id, action_id, schedule_id, occurrence_date, completed_at, status, completion_source) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual') ON CONFLICT (workspace_id, schedule_id, occurrence_date) DO UPDATE SET action_id = excluded.action_id, completed_at = excluded.completed_at, status = excluded.status, completion_source = 'manual'",
        )
        .bind(
          crypto.randomUUID(),
          workspaceId,
          operation.actionId,
          operation.scheduleId,
          occurrence.originalDate,
          operation.status === "completed" ? now : null,
          operation.status,
        )
        .run();
      return null;
    }
    case "removeCompletion": {
      const occurrence = await editableOccurrence(
        db,
        workspaceId,
        operation.scheduleId,
        operation.date,
      );
      await db
        .prepare(
          "UPDATE completions SET status = 'in_progress', completed_at = NULL WHERE workspace_id = ? AND schedule_id = ? AND occurrence_date = ?",
        )
        .bind(workspaceId, operation.scheduleId, occurrence.originalDate)
        .run();
      return null;
    }
    case "setRitualItemCompletion": {
      const occurrence = await editableOccurrence(
        db,
        workspaceId,
        operation.scheduleId,
        operation.date,
      );
      const item = await db
        .prepare(
          "SELECT id FROM ritual_items WHERE id = ? AND workspace_id = ? AND ritual_action_id = ? AND archived_at IS NULL",
        )
        .bind(operation.ritualItemId, workspaceId, occurrence.action.id)
        .first();
      if (!item || occurrence.action.type !== "ritual")
        throw new WorkspaceRequestError("Пункт ритуала или расписание не найдено.", 404);
      let itemStatement: D1PreparedStatement;
      if (operation.done) {
        itemStatement = db
          .prepare(
            "INSERT INTO ritual_item_completions (id, workspace_id, ritual_item_id, schedule_id, occurrence_date) VALUES (?, ?, ?, ?, ?) ON CONFLICT (workspace_id, ritual_item_id, schedule_id, occurrence_date) DO NOTHING",
          )
          .bind(
            crypto.randomUUID(),
            workspaceId,
            operation.ritualItemId,
            operation.scheduleId,
            occurrence.originalDate,
          );
      } else {
        itemStatement = db
          .prepare(
            "DELETE FROM ritual_item_completions WHERE workspace_id = ? AND ritual_item_id = ? AND schedule_id = ? AND occurrence_date = ?",
          )
          .bind(workspaceId, operation.ritualItemId, operation.scheduleId, occurrence.originalDate);
      }
      await db.batch([itemStatement, ritualCompletionStatement(db, workspaceId, occurrence, now)]);
      return null;
    }
    case "saveReflection": {
      const existing = await db
        .prepare(
          "SELECT id, real_result, effective_actions, obstacles, system_change, next_experiment FROM reflections WHERE workspace_id = ? AND month = ?",
        )
        .bind(workspaceId, operation.month)
        .first<Reflection>();
      const value = (field: keyof typeof operation.answers): string | null =>
        Object.prototype.hasOwnProperty.call(operation.answers, field)
          ? (operation.answers[field] ?? null)
          : (existing?.[field] ?? null);
      await db
        .prepare(
          "INSERT INTO reflections (id, workspace_id, month, real_result, effective_actions, obstacles, system_change, next_experiment) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id, month) DO UPDATE SET real_result = excluded.real_result, effective_actions = excluded.effective_actions, obstacles = excluded.obstacles, system_change = excluded.system_change, next_experiment = excluded.next_experiment",
        )
        .bind(
          existing?.id ?? crypto.randomUUID(),
          workspaceId,
          operation.month,
          value("real_result"),
          value("effective_actions"),
          value("obstacles"),
          value("system_change"),
          value("next_experiment"),
        )
        .run();
      return null;
    }
  }
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

export async function handleWorkspaceApi(request: Request, db: D1Database): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);
  if (!sameOrigin(request)) return json({ error: "Запрос из другого источника отклонён." }, 403);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json({ error: "Запрос слишком большой." }, 413);

  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES)
      return json({ error: "Запрос слишком большой." }, 413);
    const raw: unknown = JSON.parse(body);
    const parsed = requestSchema.parse(raw);
    const seedDate =
      parsed.type === "bootstrap" ? parsed.seedDate : new Date().toISOString().slice(0, 10);
    const workspace = await resolveWorkspace(db, request, seedDate);
    const legacy = parsed.type === "bootstrap" ? parsed.legacy : undefined;
    await initializeWorkspace(db, workspace, seedDate, legacy);
    await finalizeMonthlyReflections(db, workspace.id);

    if (parsed.type === "reflectionSettings") {
      localToday(parsed.timezone);
      const context = await readReflectionContext(db, workspace.id, parsed.timezone);
      const deviceEnabled = Boolean(
        parsed.endpoint &&
        (await db
          .prepare(
            "SELECT 1 FROM push_subscriptions WHERE workspace_id=? AND endpoint=? AND reflection_enabled=1",
          )
          .bind(workspace.id, parsed.endpoint)
          .first()),
      );
      return json({ data: { ...context, deviceEnabled } }, 200, workspace.cookie);
    }

    if (parsed.type === "bootstrap") {
      const data = await readWorkspace(db, workspace.id);
      return json({ data }, 200, workspace.cookie);
    }

    if (parsed.type === "week") {
      // The cookie is a credential. Never expose it as a client storage key.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(workspace.id));
      const drafts = await db
        .prepare(
          "SELECT week_start,reflection_type,month_start FROM weekly_reflections WHERE workspace_id=? AND status='draft' AND week_start<>? ORDER BY week_start DESC",
        )
        .bind(workspace.id, parsed.week)
        .all<{
          week_start: string;
          reflection_type: "weekly" | "monthly";
          month_start: string | null;
        }>();
      const entry = await readWeek(db, workspace.id, parsed.week);
      const cycle = cycleForWeek(
        await readReflectionContext(db, workspace.id, parsed.timezone ?? "UTC"),
        parsed.week,
      );
      const period = entry ?? cycle;
      const previousExperiment = await readPreviousExperiment(
        db,
        workspace.id,
        parsed.week,
        cycle.planned_date,
      );
      const legacyMonth =
        !entry && period.month_start && (await hasLegacyMonth(db, workspace.id, period.month_start))
          ? period.month_start
          : null;
      const today = localToday(entry?.reflection_timezone ?? parsed.timezone ?? "UTC");
      const provisional = Boolean(period.month_start && today <= monthEnd(period.month_start));
      const liveFacts =
        !legacyMonth &&
        period.month_start &&
        (!entry || entry.status === "draft" || !entry.facts_finalized_at)
          ? await readMonthlyFacts(db, workspace.id, period.month_start, today)
          : null;
      return json(
        {
          data: {
            scope: Array.from(new Uint8Array(digest)).join("-"),
            entry,
            drafts: drafts.results.map((row) => row.week_start),
            draftPeriods: drafts.results,
            period: { reflection_type: period.reflection_type, month_start: period.month_start },
            monthlyFacts: liveFacts,
            provisional,
            legacyMonth,
            previousExperiment,
          },
        },
        200,
        workspace.cookie,
      );
    }
    if (parsed.type === "history") {
      if (parsed.month) {
        // A cycle's stored period determines its history month. Legacy weekly
        // records without a planned date retain their original Sunday boundary.
        const monthOfWeek = `CASE reflection_type WHEN 'monthly' THEN month_start
          ELSE substr(coalesce(planned_date,week_end),1,7)||'-01' END`;
        const [rows, bounds] = await db.batch([
          db
            .prepare(
              `
            SELECT week_start period, CASE reflection_type WHEN 'monthly' THEN 'monthly' ELSE 'week' END kind,
              substr(real_result,1,250) preview, coalesce(planned_date,week_end) ending, month_start
            FROM weekly_reflections WHERE workspace_id=? AND status='completed' AND (${monthOfWeek})=?
            UNION ALL
            SELECT month, 'month', substr(real_result,1,250), date(month,'+1 month','-1 day'), month
            FROM reflections WHERE workspace_id=? AND month=?
            ORDER BY ending DESC,kind DESC,period DESC
          `,
            )
            .bind(workspace.id, parsed.month, workspace.id, parsed.month),
          db
            .prepare(
              `
            SELECT min(history_month) earliest_month FROM (
              SELECT min(${monthOfWeek}) history_month FROM weekly_reflections WHERE workspace_id=? AND status='completed'
              UNION ALL SELECT min(month) FROM reflections WHERE workspace_id=?
            )
          `,
            )
            .bind(workspace.id, workspace.id),
        ]);
        const first = bounds?.results[0] as { earliest_month: string | null } | undefined;
        return json(
          {
            data: {
              entries: rows?.results ?? [],
              earliest_month: first?.earliest_month ?? null,
            },
          },
          200,
          workspace.cookie,
        );
      }
      const rows = await db
        .prepare(
          `
       SELECT week_start period, CASE reflection_type WHEN 'monthly' THEN 'monthly' ELSE 'week' END kind, substr(real_result,1,250) preview, coalesce(planned_date,week_end) ending, month_start
       FROM weekly_reflections WHERE workspace_id=? AND status='completed'
       UNION ALL
       SELECT month, 'month', substr(real_result,1,250), date(month,'+1 month','-1 day'), month
       FROM reflections WHERE workspace_id=? ORDER BY ending DESC,kind DESC LIMIT 11 OFFSET ?
      `,
        )
        .bind(workspace.id, workspace.id, parsed.offset ?? 0)
        .all();
      return json(
        { data: { entries: rows.results.slice(0, 10), more: rows.results.length > 10 } },
        200,
        workspace.cookie,
      );
    }
    const result = await mutate(db, workspace.id, parsed.operation);
    await db
      .prepare("UPDATE workspaces SET updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), workspace.id)
      .run();
    return json({ data: result }, 200, workspace.cookie);
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return json({ error: "Некорректные данные запроса." }, 400);
    }
    if (error instanceof WorkspaceRequestError) {
      return json({ error: error.message }, error.status);
    }
    console.error(JSON.stringify({ event: "workspace_api_error", error }));
    return json({ error: "Не удалось обработать запрос." }, 500);
  }
}

const pushSubscriptionSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(4_000),
    keys: z.object({ p256dh: z.string().min(1).max(1_000), auth: z.string().min(1).max(1_000) }),
  }),
  timezone: z.string().min(1).max(100),
});

/** Registers one browser/device for real Web Push delivery. */
export async function handlePushSubscriptionApi(
  request: Request,
  db: D1Database,
  publicKey: string | undefined,
): Promise<Response> {
  if (!sameOrigin(request)) return json({ error: "Запрос из другого источника отклонён." }, 403);
  if (!publicKey) return json({ error: "Уведомления ещё не настроены на сервере." }, 503);
  if (request.method === "GET") return json({ publicKey });
  if (request.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);
  const workspaceId = cookieValue(request);
  if (!workspaceId) return json({ error: "Сначала откройте приложение." }, 400);
  try {
    const payload = pushSubscriptionSchema.parse(await request.json());
    const workspace = await db
      .prepare("SELECT id FROM workspaces WHERE id = ?")
      .bind(workspaceId)
      .first();
    if (!workspace) return json({ error: "Рабочее пространство не найдено." }, 404);
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO push_subscriptions (id, workspace_id, endpoint, p256dh, auth, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET reflection_enabled = CASE WHEN push_subscriptions.workspace_id=excluded.workspace_id THEN push_subscriptions.reflection_enabled ELSE 0 END, workspace_id = excluded.workspace_id, p256dh = excluded.p256dh, auth = excluded.auth, timezone = excluded.timezone, updated_at = excluded.updated_at",
      )
      .bind(
        crypto.randomUUID(),
        workspaceId,
        payload.subscription.endpoint,
        payload.subscription.keys.p256dh,
        payload.subscription.keys.auth,
        payload.timezone,
        now,
        now,
      )
      .run();
    return json({ ok: true });
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: "Некорректные данные устройства." }, 400);
    console.error(JSON.stringify({ event: "push_subscription_error", error }));
    return json({ error: "Не удалось сохранить устройство." }, 500);
  }
}
