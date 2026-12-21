-- Existing records retain their weekly identity; older monthly records stay in reflections.
ALTER TABLE weekly_reflections ADD COLUMN reflection_type TEXT NOT NULL DEFAULT 'weekly'
  CHECK (reflection_type IN ('weekly','monthly'));
ALTER TABLE weekly_reflections ADD COLUMN month_start TEXT;
ALTER TABLE weekly_reflections ADD COLUMN reflection_timezone TEXT;
ALTER TABLE weekly_reflections ADD COLUMN facts_finalized_at TEXT;

CREATE INDEX monthly_reflections_pending
  ON weekly_reflections(workspace_id, month_start)
  WHERE reflection_type='monthly' AND status='completed' AND facts_finalized_at IS NULL;

-- Historical configuration before an edit, used only in monthly reporting.
-- The earliest applicable boundary supplies the rules for dates before an edit.
CREATE TABLE reflection_action_history (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  action_id TEXT NOT NULL,
  effective_until TEXT NOT NULL,
  configuration_json TEXT NOT NULL,
  FOREIGN KEY(workspace_id,action_id) REFERENCES actions(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX reflection_action_history_lookup
  ON reflection_action_history(workspace_id,action_id,effective_until,id);
