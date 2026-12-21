CREATE TABLE reflection_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 1 AND 7),
  local_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  reminders_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reminders_enabled IN (0,1)),
  effective_week TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- The Monday key remains the cycle identity. Older cycles retain their planned weekday.
CREATE TABLE reflection_schedule_history (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  effective_week TEXT NOT NULL,
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 1 AND 7),
  PRIMARY KEY(workspace_id,effective_week)
);

ALTER TABLE weekly_reflections ADD COLUMN planned_date TEXT;
ALTER TABLE push_subscriptions ADD COLUMN reflection_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reflection_enabled IN (0,1));

CREATE UNIQUE INDEX monthly_review_once
  ON weekly_reflections(workspace_id,month_start)
  WHERE reflection_type='monthly';

CREATE TABLE reflection_reminder_deliveries (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,subscription_id,week_start)
);
