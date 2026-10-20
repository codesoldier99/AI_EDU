"""SQLite 存储：会话、只追加事件流、实验报告。

事件表由触发器禁止 UPDATE / DELETE —— 成绩可依事件流复算，这是可审计的基础。
"""
import json
import sqlite3
import threading
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS session (
  sid TEXT PRIMARY KEY,
  user_json TEXT NOT NULL,
  ilab_token TEXT,
  created_at REAL NOT NULL,
  last_seen REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sid TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  client_at TEXT,
  server_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_sid ON event(sid);
CREATE TRIGGER IF NOT EXISTS event_no_update BEFORE UPDATE ON event
BEGIN SELECT RAISE(ABORT, 'event is append-only'); END;
CREATE TRIGGER IF NOT EXISTS event_no_delete BEFORE DELETE ON event
BEGIN SELECT RAISE(ABORT, 'event is append-only'); END;
CREATE TABLE IF NOT EXISTS report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sid TEXT NOT NULL,
  score REAL NOT NULL,
  payload TEXT NOT NULL,
  html TEXT NOT NULL,
  ilab_status TEXT,
  created_at REAL NOT NULL
);
"""


class Store:
    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)
        self._db.commit()

    def _exec(self, sql, args=()):
        with self._lock:
            cur = self._db.execute(sql, args)
            self._db.commit()
            return cur

    def _query(self, sql, args=()):
        with self._lock:
            return self._db.execute(sql, args).fetchall()

    # ---- 会话 ----
    def create_session(self, sid, user, ilab_token=None):
        now = time.time()
        self._exec("INSERT INTO session(sid,user_json,ilab_token,created_at,last_seen) VALUES(?,?,?,?,?)",
                   (sid, json.dumps(user, ensure_ascii=False), ilab_token, now, now))

    def touch(self, sid):
        cur = self._exec("UPDATE session SET last_seen=? WHERE sid=?", (time.time(), sid))
        return cur.rowcount > 0

    def get_session(self, sid):
        rows = self._query("SELECT sid,user_json,ilab_token,created_at,last_seen FROM session WHERE sid=?", (sid,))
        if not rows:
            return None
        r = rows[0]
        return {"sid": r[0], "user": json.loads(r[1]), "ilab_token": r[2], "created_at": r[3], "last_seen": r[4]}

    def active_sessions(self, window_s):
        return self._query("SELECT COUNT(*) FROM session WHERE last_seen>?", (time.time() - window_s,))[0][0]

    # ---- 事件（只追加） ----
    def append_event(self, sid, etype, payload, client_at=None):
        self._exec("INSERT INTO event(sid,type,payload,client_at,server_at) VALUES(?,?,?,?,?)",
                   (sid, etype, json.dumps(payload, ensure_ascii=False)[:20000], client_at, time.time()))

    def events(self, sid):
        rows = self._query("SELECT id,type,payload,client_at,server_at FROM event WHERE sid=? ORDER BY id", (sid,))
        return [{"id": r[0], "type": r[1], "payload": json.loads(r[2]), "client_at": r[3], "server_at": r[4]} for r in rows]

    # ---- 报告 ----
    def save_report(self, sid, score, payload, html, ilab_status=None):
        self._exec("INSERT INTO report(sid,score,payload,html,ilab_status,created_at) VALUES(?,?,?,?,?,?)",
                   (sid, score, json.dumps(payload, ensure_ascii=False), html, ilab_status, time.time()))

    def stats(self):
        return {
            "sessions": self._query("SELECT COUNT(*) FROM session")[0][0],
            "reports": self._query("SELECT COUNT(*) FROM report")[0][0],
            "events": self._query("SELECT COUNT(*) FROM event")[0][0],
        }
