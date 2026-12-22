-- 专周平台升级：审计工作量日志 + PR 苏格拉底关卡。
-- 100% 向后兼容：仅 CREATE TABLE IF NOT EXISTS，不改动既有表与数据。

-- 审计引擎每次跑完记一笔（教师工作量削减观测，非教师评价）
CREATE TABLE IF NOT EXISTS audit_run_log (
  id            INTEGER PRIMARY KEY,
  course_code   TEXT NOT NULL DEFAULT '',
  n_nudges      INTEGER NOT NULL DEFAULT 0,
  n_escalations INTEGER NOT NULL DEFAULT 0,
  n_repos       INTEGER NOT NULL DEFAULT 0,
  payload       TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_run_course ON audit_run_log(course_code, created_at);

CREATE TABLE IF NOT EXISTS audit_nudge_log (
  id          INTEGER PRIMARY KEY,
  course_code TEXT NOT NULL DEFAULT '',
  sid         TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT '',
  channel     TEXT NOT NULL DEFAULT 'digest',
  message     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_nudge_course ON audit_nudge_log(course_code, created_at);

-- PR 苏格拉底掌握关卡：一题一答，passed / needs_revision
CREATE TABLE IF NOT EXISTS pr_socratic_gate (
  id            INTEGER PRIMARY KEY,
  course_code   TEXT NOT NULL DEFAULT '',
  student_sid   TEXT NOT NULL DEFAULT '',
  pr_ref        TEXT NOT NULL DEFAULT '',          -- PR URL / 编号 / 本地路径
  language      TEXT NOT NULL DEFAULT 'python',
  diff_excerpt  TEXT NOT NULL DEFAULT '',
  pattern_hit   TEXT NOT NULL DEFAULT '',          -- 命中的静态模式名
  question      TEXT NOT NULL DEFAULT '',
  question_source TEXT NOT NULL DEFAULT 'rules',   -- rules | llm
  student_answer TEXT NOT NULL DEFAULT '',
  evaluation    TEXT NOT NULL DEFAULT '',          -- JSON：{passed, score, feedback}
  status        TEXT NOT NULL DEFAULT 'open',      -- open | passed | needs_revision
  created_at    TEXT NOT NULL,
  answered_at   TEXT,
  closed_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_prgate_sid ON pr_socratic_gate(student_sid, created_at);
CREATE INDEX IF NOT EXISTS idx_prgate_status ON pr_socratic_gate(status, course_code);
