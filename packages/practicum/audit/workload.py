"""教师工作量削减观测日志。

只记「系统自动处理了多少 / 升级给教师多少」，不生成任何针对教师的评价。
"""
from __future__ import annotations

from packages.core.db import dumps, get_db
from packages.core.timeutil import now_str


def log_audit_run(*, course_code: str, n_nudges: int, n_escalations: int,
                  n_repos: int = 0, payload: dict | None = None) -> int:
    return get_db().execute(
        "INSERT INTO audit_run_log(course_code, n_nudges, n_escalations, n_repos,"
        " payload, created_at) VALUES(?,?,?,?,?,?)",
        (course_code, int(n_nudges), int(n_escalations), int(n_repos),
         dumps(payload or {}), now_str()),
    )


def log_nudge(*, course_code: str, sid: str, kind: str, message: str,
              channel: str = "digest") -> int:
    return get_db().execute(
        "INSERT INTO audit_nudge_log(course_code, sid, kind, channel, message, created_at)"
        " VALUES(?,?,?,?,?,?)",
        (course_code, sid, kind, channel, message, now_str()),
    )


def workload_stats(course_code: str | None = None, days: int = 30) -> dict:
    db = get_db()
    where = " WHERE created_at >= datetime('now', ?)"
    params: list = [f"-{int(days)} days"]
    if course_code:
        where += " AND course_code=?"
        params.append(course_code)
    runs = db.query(
        "SELECT course_code, n_nudges, n_escalations, n_repos, created_at"
        f" FROM audit_run_log{where} ORDER BY id DESC", params)
    nudges = db.query(
        f"SELECT kind, COUNT(*) AS n FROM audit_nudge_log{where} GROUP BY kind", params)
    total_nudge = sum(int(r["n_nudges"]) for r in runs)
    total_esc = sum(int(r["n_escalations"]) for r in runs)
    return {
        "days": days,
        "course_code": course_code,
        "n_runs": len(runs),
        "total_nudges": total_nudge,
        "total_escalations": total_esc,
        "auto_handled_ratio": round(total_nudge / max(total_nudge + total_esc, 1), 3),
        "nudge_by_kind": {r["kind"]: r["n"] for r in nudges},
        "runs": runs[:50],
        "note": "本数据仅观测系统是否替教师处理了例行事项，不进入任何教师考核",
    }
