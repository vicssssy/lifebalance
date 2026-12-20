CREATE TABLE weekly_reflections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL CHECK (strftime('%w',week_start) = '1'),
  week_end TEXT NOT NULL CHECK (week_end = date(week_start,'+6 days')),
  status TEXT NOT NULL CHECK (status IN ('draft','completed')),
  real_result TEXT,
  effective_actions TEXT,
  obstacles TEXT,
  system_change TEXT,
  next_experiment TEXT,
  facts_snapshot_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  UNIQUE(workspace_id, week_start),
  CHECK (status = 'draft' OR (completed_at IS NOT NULL AND facts_snapshot_json IS NOT NULL))
);
CREATE INDEX weekly_history ON weekly_reflections(workspace_id,status,week_start DESC);

-- Latest applicable revision wins. A temporary revision expires without deleting the previous rule.
CREATE TABLE schedule_versions (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_until TEXT,
  weekdays_json TEXT NOT NULL,
  start_time TEXT,
  duration_seconds INTEGER,
  reflection_week TEXT,
  CHECK (effective_until IS NULL OR effective_until >= effective_from),
  FOREIGN KEY(workspace_id,schedule_id) REFERENCES schedules(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,reflection_week) REFERENCES weekly_reflections(workspace_id,week_start)
);
CREATE INDEX schedule_versions_lookup ON schedule_versions(workspace_id,schedule_id,id DESC);
