"""DB 分析：前/后测基线、知识点正确率、四象限分层、对照班污染检测。"""
from __future__ import annotations

from dataclasses import dataclass

from packages.core.db import get_db
from packages.coursepack.access import is_control_klass, is_workbench_enabled
from packages.coursepack.loader import load_course
from packages.state import repo as state_repo


@dataclass
class Quadrant:
    """四象限分层标签（只用于教师例外摘要，不进学生端排名）。"""
    key: str
    label: str
    color: str   # red/yellow/green/blue


Q_RED = Quadrant("red", "红灯高危", "red")       # pre<60 & 0 submissions
Q_YELLOW = Quadrant("yellow", "黄灯未启动", "yellow")  # pre>=90 & 0 submissions
Q_GREEN = Quadrant("green", "绿灯逆袭", "green")  # pre<60 & active
Q_BLUE = Quadrant("blue", "蓝灯稳进", "blue")     # 其他活跃/正常


def _pkg(course_code: str | None):
    try:
        return load_course(course_code or "PY-WEEK-2026W52")
    except FileNotFoundError:
        return None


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


def _n_submitted_papers(student_id: int) -> int:
    return int(get_db().scalar(
        "SELECT COUNT(*) FROM quiz_paper WHERE student_id=? AND submitted_at IS NOT NULL"
        " AND submitted_at!=''", (student_id,)) or 0)


def _n_ask_solve(student_id: int) -> dict:
    db = get_db()
    ask = int(db.scalar(
        "SELECT COUNT(*) FROM learning_event WHERE student_id=? AND event_type IN"
        " ('ask_turn','ask')", (student_id,)) or 0)
    solve = int(db.scalar(
        "SELECT COUNT(*) FROM learning_event WHERE student_id=? AND event_type LIKE 'solve%'",
        (student_id,)) or 0)
    return {"ask": ask, "solve": solve}


def classify_one(student_id: int, *, pre_code: str, low: float = 60.0,
                 high: float = 90.0) -> dict:
    st = state_repo.get_student(student_id)
    if not st:
        return {"student_id": student_id, "error": "not found"}
    pre = _exam_pct(student_id, pre_code)
    n_sub = _n_submitted_papers(student_id)
    active = n_sub > 0
    q: Quadrant
    if pre is not None and pre < low and not active:
        q = Q_RED
    elif pre is not None and pre >= high and not active:
        q = Q_YELLOW
    elif pre is not None and pre < low and active:
        q = Q_GREEN
    else:
        q = Q_BLUE
    inter = _n_ask_solve(student_id)
    return {
        "student_id": student_id,
        "sid": st["sid"],
        "name": st["name"],
        "klass": st["klass"],
        "cohort": st.get("cohort") or "",
        "workbench_enabled": is_workbench_enabled(student_id=student_id),
        "is_control": is_control_klass(st["klass"]),
        "pre_score_pct": pre,
        "n_submitted_papers": n_sub,
        "ask_count": inter["ask"],
        "solve_count": inter["solve"],
        "quadrant": q.key,
        "quadrant_label": q.label,
        "quadrant_color": q.color,
    }


def classify_students(course_code: str | None = None,
                      klass: str | None = None) -> list[dict]:
    pkg = _pkg(course_code)
    pre = (pkg.assessments.pre_exam if pkg else "") or "PY-WEEK-PRE"
    low = float(pkg.icebreaker_score_below if pkg else 60.0)
    students = state_repo.list_students(klass)
    # 若指定了课程代码，优先筛 cohort 匹配的学生；否则全库
    out = []
    for st in students:
        if course_code and st.get("cohort") and st["cohort"] != (pkg.code if pkg else course_code):
            # 有 cohort 但不匹配本课：跳过；空 cohort 的演示生仍纳入以便测试
            if st["cohort"] not in ("", pkg.code if pkg else ""):
                continue
        out.append(classify_one(st["id"], pre_code=pre, low=low))
    return out


def pretest_posttest_baseline(course_code: str | None = None) -> dict:
    """按班级汇总前/后测基线（均值、人数、提交率）。"""
    pkg = _pkg(course_code)
    papers = {
        "pre": (pkg.assessments.pre_exam if pkg else "") or "PY-WEEK-PRE",
        "post_t1": (pkg.assessments.post_exam_t1 if pkg else "") or "PY-WEEK-POST1",
        "post_t2": (pkg.assessments.post_exam_t2 if pkg else "") or "PY-WEEK-POST2",
    }
    by_klass: dict[str, dict] = {}
    for st in state_repo.list_students():
        k = st["klass"] or "未分班"
        bucket = by_klass.setdefault(k, {
            "klass": k, "n": 0,
            "pre": [], "post_t1": [], "post_t2": [],
        })
        bucket["n"] += 1
        for role, code in papers.items():
            pct = _exam_pct(st["id"], code)
            if pct is not None:
                bucket[role].append(pct)

    def _summ(vals: list[float], n_total: int) -> dict:
        if not vals:
            return {"n": 0, "mean": None, "submit_rate": 0.0}
        return {
            "n": len(vals),
            "mean": round(sum(vals) / len(vals), 2),
            "submit_rate": round(len(vals) / max(n_total, 1), 3),
        }

    classes = []
    for k, b in sorted(by_klass.items()):
        classes.append({
            "klass": k,
            "n_students": b["n"],
            "pre": _summ(b["pre"], b["n"]),
            "post_t1": _summ(b["post_t1"], b["n"]),
            "post_t2": _summ(b["post_t2"], b["n"]),
        })
    return {"course": pkg.code if pkg else course_code, "papers": papers, "classes": classes}


def kp_accuracy(course_code: str | None = None, exam_code: str | None = None) -> list[dict]:
    """某场考试上各知识点正确率（已判定的题）。"""
    pkg = _pkg(course_code)
    exam_code = exam_code or ((pkg.assessments.pre_exam if pkg else "") or "PY-WEEK-PRE")
    rows = get_db().query(
        "SELECT kp.code, kp.name, a.is_correct, st.klass"
        " FROM exam_answer a"
        " JOIN exam_session s ON s.id=a.session_id"
        " JOIN exam e ON e.id=s.exam_id"
        " JOIN student st ON st.id=s.student_id"
        " JOIN question q ON q.id=a.question_id"
        " JOIN knowledge_point kp ON kp.id=q.kp_id"
        " WHERE e.code=? AND s.status='submitted' AND a.is_correct IS NOT NULL",
        (exam_code,),
    )
    agg: dict[str, dict] = {}
    for r in rows:
        key = r["code"]
        st = agg.setdefault(key, {"code": key, "name": r["name"], "n": 0, "correct": 0,
                                  "by_klass": {}})
        st["n"] += 1
        st["correct"] += int(r["is_correct"])
        bk = st["by_klass"].setdefault(r["klass"] or "", {"n": 0, "correct": 0})
        bk["n"] += 1
        bk["correct"] += int(r["is_correct"])
    out = []
    for st in sorted(agg.values(), key=lambda x: x["code"]):
        out.append({
            "code": st["code"], "name": st["name"], "n": st["n"],
            "accuracy": round(st["correct"] / st["n"], 3) if st["n"] else None,
            "by_klass": {
                k: {"n": v["n"],
                    "accuracy": round(v["correct"] / v["n"], 3) if v["n"] else None}
                for k, v in st["by_klass"].items()
            },
        })
    return out


def detect_contamination(course_code: str | None = None) -> list[dict]:
    """对照班污染：对照班学生却产生了工作台事件（练习/追问/解题）。"""
    flags = []
    for st in state_repo.list_students():
        if not is_control_klass(st["klass"]):
            continue
        n_quiz = _n_submitted_papers(st["id"])
        inter = _n_ask_solve(st["id"])
        n_lab = int(get_db().scalar(
            "SELECT COUNT(*) FROM learning_event WHERE student_id=? AND source='practicum'",
            (st["id"],)) or 0)
        if n_quiz or inter["ask"] or inter["solve"] or n_lab:
            flags.append({
                "student_id": st["id"], "sid": st["sid"], "name": st["name"],
                "klass": st["klass"],
                "n_submitted_papers": n_quiz,
                "ask_count": inter["ask"], "solve_count": inter["solve"],
                "lab_events": n_lab,
                "severity": "high" if (inter["ask"] + inter["solve"] + n_lab) > 0 else "medium",
                "note": "对照班出现工作台/迁移事件，可能污染准实验",
            })
    return flags
