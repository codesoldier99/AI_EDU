"""IEEE Access 研究数据导出：匿名化 ANCOVA / BKT / 交互 / Git / 工作量。"""
from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

from packages.core.config import ROOT
from packages.core.db import get_db
from packages.coursepack.loader import load_course
from packages.state import repo as state_repo

from .analytics import classify_students, pretest_posttest_baseline
from .workload import workload_stats


def _pseudo(sid: str, klass: str) -> str:
    """稳定化名：实验班 Exx / 对照班 Cxx；基于 sid 哈希，不含姓名。"""
    h = hashlib.sha256(sid.encode("utf-8")).hexdigest()[:6]
    prefix = "C" if ("对照" in (klass or "") or klass in ("ctrl", "control")) else "E"
    return f"{prefix}{h}"


def _exam_pct(student_id: int, exam_code: str) -> float | None:
    if not exam_code:
        return None
    row = get_db().query_one(
        "SELECT s.total_score, e.total_score AS exam_total FROM exam_session s"
        " JOIN exam e ON e.id=s.exam_id"
        " WHERE s.student_id=? AND e.code=? AND s.status='submitted'"
        " ORDER BY s.submitted_at DESC LIMIT 1",
        (student_id, exam_code),
    )
    if not row:
        return None
    total = float(row["exam_total"] or 0) or 100.0
    return round(100.0 * float(row["total_score"] or 0) / total, 2)


def ancova_table(course_code: str | None = None) -> list[dict]:
    """ANCOVA 就绪：pre（协变量）、post（结果）、group（实验/对照）。"""
    try:
        pkg = load_course(course_code or "PY-WEEK-2026W52")
        pre_c = pkg.assessments.pre_exam or "PY-WEEK-PRE"
        post_c = pkg.assessments.post_exam_t1 or "PY-WEEK-POST1"
        post2_c = pkg.assessments.post_exam_t2 or ""
        code = pkg.code
    except FileNotFoundError:
        pre_c, post_c, post2_c, code = "PY-WEEK-PRE", "PY-WEEK-POST1", "", course_code or ""

    rows = []
    for st in state_repo.list_students():
        if st.get("cohort") and code and st["cohort"] not in ("", code):
            continue
        pre = _exam_pct(st["id"], pre_c)
        post = _exam_pct(st["id"], post_c)
        post2 = _exam_pct(st["id"], post2_c) if post2_c else None
        group = "control" if ("对照" in (st["klass"] or "")) else "experimental"
        rows.append({
            "student_id": _pseudo(st["sid"], st["klass"]),
            "group": group,
            "klass_label": "对照班" if group == "control" else "实验班",
            "pre_score": pre,
            "post_score": post,
            "post_t2_score": post2,
            "course": code,
        })
    return rows


def bkt_trajectories(course_code: str | None = None, limit_events: int = 50000) -> list[dict]:
    """掌握度轨迹：匿名 sid + kp + p_mastery 时间线（来自 mastery_state 快照 + 事件序）。"""
    try:
        pkg = load_course(course_code or "PY-WEEK-2026W52")
        kps = set(pkg.kps or [])
        code = pkg.code
    except FileNotFoundError:
        kps, code = set(), course_code or ""

    db = get_db()
    # 当前掌握态
    mastery = db.query(
        "SELECT m.student_id, m.p_mastery, m.confidence, m.evidence_count, m.updated_at,"
        " kp.code AS kp_code, st.sid, st.klass, st.cohort"
        " FROM mastery_state m"
        " JOIN knowledge_point kp ON kp.id=m.kp_id"
        " JOIN student st ON st.id=m.student_id"
        " ORDER BY m.student_id, kp.code"
    )
    out = []
    for r in mastery:
        if code and r.get("cohort") and r["cohort"] not in ("", code):
            continue
        if kps and r["kp_code"] not in kps:
            continue
        out.append({
            "student_id": _pseudo(r["sid"], r["klass"]),
            "group": "control" if "对照" in (r["klass"] or "") else "experimental",
            "kp_code": r["kp_code"],
            "p_mastery": r["p_mastery"],
            "confidence": r["confidence"],
            "evidence_count": r["evidence_count"],
            "updated_at": r["updated_at"],
        })
    return out[:limit_events]


def interaction_counts(course_code: str | None = None) -> list[dict]:
    rows = classify_students(course_code)
    return [{
        "student_id": _pseudo(r["sid"], r["klass"]),
        "group": "control" if r.get("is_control") else "experimental",
        "ask_count": r.get("ask_count") or 0,
        "solve_count": r.get("solve_count") or 0,
        "n_submitted_papers": r.get("n_submitted_papers") or 0,
        "quadrant": r.get("quadrant"),
        "pre_score_pct": r.get("pre_score_pct"),
    } for r in rows]


def git_telemetry_scores(git_audits: list[dict] | None = None) -> list[dict]:
    out = []
    for g in git_audits or []:
        sid = g.get("sid") or ""
        out.append({
            "student_id": _pseudo(sid, "") if sid else "",
            "sid_hash": hashlib.sha256(sid.encode()).hexdigest()[:10] if sid else "",
            "n_commits": g.get("n_commits") or 0,
            "n_mismatch": g.get("n_mismatch") or 0,
            "n_bulk_clusters": g.get("n_bulk_clusters") or 0,
            "has_owners": int(bool(g.get("has_owners"))),
            "has_ai_usage": int(bool(g.get("has_ai_usage"))),
            "telemetry_score": g.get("score"),
        })
    return out


def export_research_tables(course_code: str | None = None,
                           git_audits: list[dict] | None = None) -> dict:
    return {
        "ancova": ancova_table(course_code),
        "bkt_trajectories": bkt_trajectories(course_code),
        "interactions": interaction_counts(course_code),
        "git_telemetry": git_telemetry_scores(git_audits),
        "teacher_workload": [workload_stats(course_code)],
        "baseline": pretest_posttest_baseline(course_code),
        "meta": {
            "course": course_code or "PY-WEEK-2026W52",
            "anonymization": "sha256(sid)[:6] with E/C prefix; no names",
            "note": "Ready for ANCOVA (pre covariate, post outcome, group factor)",
        },
    }


def _write_csv(path: Path, rows: list[dict]) -> int:
    if not rows:
        path.write_text("", encoding="utf-8")
        return 0
    keys = list(rows[0].keys())
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        for r in rows:
            w.writerow(r)
    return len(rows)


def write_research_export(course_code: str | None = None,
                          out_dir: str | Path | None = None,
                          git_audits: list[dict] | None = None) -> dict:
    data = export_research_tables(course_code, git_audits=git_audits)
    code = course_code or "PY-WEEK-2026W52"
    out = Path(out_dir) if out_dir else (ROOT / "var" / "practicum" / code / "ieee_export")
    out.mkdir(parents=True, exist_ok=True)
    files = {}
    for name in ("ancova", "bkt_trajectories", "interactions", "git_telemetry"):
        n = _write_csv(out / f"{name}.csv", data[name])
        files[name] = {"path": str(out / f"{name}.csv"), "rows": n}
    (out / "teacher_workload.json").write_text(
        json.dumps(data["teacher_workload"], ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "baseline.json").write_text(
        json.dumps(data["baseline"], ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "manifest.json").write_text(
        json.dumps({"files": files, "meta": data["meta"]}, ensure_ascii=False, indent=2),
        encoding="utf-8")
    files["teacher_workload"] = {"path": str(out / "teacher_workload.json"), "rows": 1}
    files["baseline"] = {"path": str(out / "baseline.json"), "rows": 1}
    return {"out_dir": str(out), "files": files, "meta": data["meta"]}
