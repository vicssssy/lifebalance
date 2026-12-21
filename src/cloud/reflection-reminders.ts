import {
  cycleCompleted,
  cycleForWeek,
  monday,
  reflectionLocalParts,
  reflectionReminderDue,
  type ReflectionSettings,
} from "../domain/reflection";
import { readReflectionContext } from "./reflection-settings";

type Device = {
  subscription_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  workspace_id: string;
};
type Payload = { title: string; body: string; url: string };
type SendPush = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: Payload,
) => Promise<unknown>;

/** The existing every-minute Worker trigger is the only scheduler. */
export async function deliverReflectionReminders(db: D1Database, send: SendPush, now = new Date()) {
  const rows = await db
    .prepare(
      `SELECT r.workspace_id,r.weekday,r.local_time,r.timezone,r.reminders_enabled,r.effective_week,r.revision,
    ps.id subscription_id,ps.endpoint,ps.p256dh,ps.auth
    FROM reflection_settings r JOIN push_subscriptions ps ON ps.workspace_id=r.workspace_id
    WHERE r.reminders_enabled=1 AND ps.reflection_enabled=1`,
    )
    .all<Device & Omit<ReflectionSettings, "reminders_enabled"> & { reminders_enabled: number }>();
  for (const row of rows.results) {
    const settings = { ...row, reminders_enabled: Boolean(row.reminders_enabled) };
    if (!reflectionReminderDue(settings, now)) continue;
    const context = await readReflectionContext(db, row.workspace_id, row.timezone);
    if (context.settings.revision !== row.revision || !reflectionReminderDue(context.settings, now))
      continue;
    const week = monday(reflectionLocalParts(row.timezone, now).date);
    const cycle = cycleForWeek(context, week);
    if (cycleCompleted(context, cycle)) continue;
    // Reserve delivery with a final settings/version/completion check. Concurrent
    // cron invocations cannot reserve the same device and Monday cycle twice.
    const claim = await db
      .prepare(
        `INSERT OR IGNORE INTO reflection_reminder_deliveries(workspace_id,subscription_id,week_start,delivered_at)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM reflection_settings WHERE workspace_id=? AND revision=? AND reminders_enabled=1)
      AND EXISTS(SELECT 1 FROM push_subscriptions WHERE id=? AND workspace_id=? AND reflection_enabled=1)
      AND NOT EXISTS(SELECT 1 FROM weekly_reflections WHERE workspace_id=? AND week_start=? AND status='completed')`,
      )
      .bind(
        row.workspace_id,
        row.subscription_id,
        week,
        now.toISOString(),
        row.workspace_id,
        row.revision,
        row.subscription_id,
        row.workspace_id,
        row.workspace_id,
        week,
      )
      .run();
    if (!claim.meta.changes) continue;
    const monthly = cycle.reflection_type === "monthly";
    try {
      await send(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        {
          title: monthly ? "Время подвести итоги месяца" : "Время подвести итоги недели",
          body: monthly
            ? "Посмотри на прошедший месяц и определи, что хочешь изменить"
            : "Посмотри, что изменилось, и реши, что делать дальше",
          url: `/reflection?week=${week}&view=write`,
        },
      );
    } catch (error) {
      const status =
        typeof error === "object" && error !== null && "statusCode" in error
          ? Number(error.statusCode)
          : 0;
      if (status === 404 || status === 410) {
        await db
          .prepare("DELETE FROM push_subscriptions WHERE id=? AND workspace_id=?")
          .bind(row.subscription_id, row.workspace_id)
          .run();
      } else if (status === 429 || status >= 500) {
        await db
          .prepare(
            "DELETE FROM reflection_reminder_deliveries WHERE workspace_id=? AND subscription_id=? AND week_start=?",
          )
          .bind(row.workspace_id, row.subscription_id, week)
          .run();
      }
      console.error(JSON.stringify({ event: "reflection_push_error", status }));
    }
  }
}
