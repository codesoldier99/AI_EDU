"""低分破冰微题循环。

面向：实验班前测 < 阈值（默认 60）且尚未提交过练习卷（或放弃率高）的学生。
目标：用 1 道对准最弱前测知识点的微题，给一个「立刻能赢」的低摩擦起点，
不是降低难度、也不是刷正确率——只是把卡住的人推进门。

判定全部确定性；组卷走现有 quiz 题库（已审题优先）。
"""
from __future__ import annotations

from dataclasses import dataclass

from packages.core.db import get_db
from packages.core.models import Message, confidence_from_evidence
from packages.coursepack.access import is_workbench_enabled
from packages.coursepack.loader import load_course
from packages.graph import repo as graph_repo
from packages.quiz import bank
from packages.state import repo as state_repo


@dataclass
class IcebreakerOffer(Message):
    eligible: bool = False
    reason: str = ""
    student_id: int = 0
    pre_exam: str = ""
    pre_score_pct: float | None = None
    n_submitted_papers: int = 0
    weakest_kp_id: int | None = None
    weakest_kp_code: str = ""
    weakest_kp_name: str = ""
    question: dict | None = None
    guidance: str = ""
    confidence: float = 0.0
    evidence_count: int = 0
    caveat: str = ""


def _course(code: str | None):
    try:
        return load_course(code or "PY-WEEK-2026W52")
    except FileNotFoundError:
        return None


def pre_exam_result(student_id: int, exam_code: str) -> dict | None:
    """返回已提交前测会话：total_score / exam.total_score → 百分制。"""
    if not exam_code:
        return None
    db = get_db()
    row = db.query_one(
        "SELECT s.id, s.total_score, s.score_a, s.submitted_at, e.total_score AS exam_total,"
        " e.code AS exam_code"
        " FROM exam_session s JOIN exam e ON e.id=s.exam_id"
        " WHERE s.student_id=? AND e.code=? AND s.status='submitted'"
        " ORDER BY s.submitted_at DESC LIMIT 1",
        (student_id, exam_code),
    )
    if not row:
        return None
    exam_total = float(row["exam_total"] or 0) or 100.0
    pct = round(100.0 * float(row["total_score"] or 0) / exam_total, 2)
    return {**row, "score_pct": pct, "exam_total": exam_total}


def submitted_practice_count(student_id: int) -> int:
    """已提交的练习卷数（quiz_paper.submitted_at 非空）。"""
    return int(get_db().scalar(
        "SELECT COUNT(*) FROM quiz_paper WHERE student_id=? AND submitted_at IS NOT NULL"
        " AND submitted_at != ''",
        (student_id,),
    ) or 0)


def abandoned_practice_count(student_id: int) -> int:
    """已组卷但未提交（放弃）的练习卷数。"""
    return int(get_db().scalar(
        "SELECT COUNT(*) FROM quiz_paper WHERE student_id=?"
        " AND (submitted_at IS NULL OR submitted_at='')",
        (student_id,),
    ) or 0)


def weakest_pretest_kp(student_id: int, exam_code: str,
                       allowed_kps: list[str] | None = None) -> dict | None:
    """从前测错题里找错得最多的知识点；并列取 exam_answer 里靠前的。"""
    db = get_db()
    rows = db.query(
        "SELECT a.question_id, a.is_correct, a.points, a.score, q.kp_id, kp.code, kp.name"
        " FROM exam_answer a"
        " JOIN exam_session s ON s.id=a.session_id"
        " JOIN exam e ON e.id=s.exam_id"
        " JOIN question q ON q.id=a.question_id"
        " JOIN knowledge_point kp ON kp.id=q.kp_id"
        " WHERE s.student_id=? AND e.code=? AND s.status='submitted'"
        " ORDER BY a.id",
        (student_id, exam_code),
    )
    if not rows:
        return None
    # 按知识点聚合：错题数优先，再看失分
    stats: dict[int, dict] = {}
    for r in rows:
        if allowed_kps and r["code"] not in allowed_kps:
            continue
        st = stats.setdefault(r["kp_id"], {
            "kp_id": r["kp_id"], "code": r["code"], "name": r["name"],
            "wrong": 0, "total": 0, "lost": 0.0,
        })
        st["total"] += 1
        ok = r["is_correct"]
        if ok is None:
            # 未判定：不算错也不算对，只计样本
            continue
        if not int(ok):
            st["wrong"] += 1
            pts = float(r["points"] or 0)
            got = float(r["score"] or 0)
            st["lost"] += max(0.0, pts - got)
    if not stats:
        return None
    ranked = sorted(stats.values(), key=lambda x: (-x["wrong"], -x["lost"], x["code"]))
    return ranked[0]


def pick_micro_question(kp_id: int) -> dict | None:
    """挑一道已审、非锚题的最简单题目；没有已审则返回 None（不把草案发给学生）。"""
    items = bank.list_for_kp(kp_id, verified_only=True, limit=20)
    if not items:
        return None
    items = sorted(items, key=lambda q: (q.difficulty, q.id))
    q = items[0]
    return q.for_student()


def evaluate(student_id: int, course_code: str | None = None) -> IcebreakerOffer:
    """判断是否应展示破冰入口，并给出微题（若有）。"""
    st = state_repo.get_student(student_id)
    if not st:
        return IcebreakerOffer(eligible=False, reason="学生不存在", student_id=student_id)

    if not is_workbench_enabled(student_id=student_id):
        return IcebreakerOffer(
            eligible=False, reason="对照班不开放工作台破冰", student_id=student_id)

    pkg = _course(course_code)
    pre_code = (pkg.assessments.pre_exam if pkg else "") or "PY-WEEK-PRE"
    threshold = float(pkg.icebreaker_score_below if pkg else 60.0)
    allowed = list(pkg.kps) if pkg and pkg.kps else None

    pre = pre_exam_result(student_id, pre_code)
    n_sub = submitted_practice_count(student_id)
    n_abandon = abandoned_practice_count(student_id)

    if not pre:
        return IcebreakerOffer(
            eligible=False, reason="尚未提交前测，请先完成前测",
            student_id=student_id, pre_exam=pre_code,
            n_submitted_papers=n_sub, evidence_count=0)

    pct = float(pre["score_pct"])
    # 高放弃率：已组 ≥2 卷且提交率 = 0
    high_abandon = n_sub == 0 and n_abandon >= 2
    if pct >= threshold and not high_abandon:
        return IcebreakerOffer(
            eligible=False,
            reason=f"前测 {pct:.0f} 分，未触发破冰（阈值 {threshold:.0f}）",
            student_id=student_id, pre_exam=pre_code, pre_score_pct=pct,
            n_submitted_papers=n_sub, evidence_count=1,
            confidence=confidence_from_evidence(1))

    if n_sub > 0 and not high_abandon:
        return IcebreakerOffer(
            eligible=False, reason="已有提交的练习卷，破冰入口关闭",
            student_id=student_id, pre_exam=pre_code, pre_score_pct=pct,
            n_submitted_papers=n_sub, evidence_count=2,
            confidence=confidence_from_evidence(2))

    weak = weakest_pretest_kp(student_id, pre_code, allowed_kps=allowed)
    offer = IcebreakerOffer(
        eligible=True,
        reason="前测偏低且尚未完成练习，建议从最弱知识点做一道破冰微题",
        student_id=student_id, pre_exam=pre_code, pre_score_pct=pct,
        n_submitted_papers=n_sub, evidence_count=2,
        confidence=confidence_from_evidence(2),
        guidance=("先别急着刷整套练习。下面这一道对准你前测里最吃力的知识点——"
                  "做对一次，再回到「出题测练」按缺口推进。"),
    )
    if not weak:
        # 前测有分但答卷细节缺失：退回到课程包第一个 KP
        if allowed:
            kp = graph_repo.get_kp_by_code(allowed[0])
            if kp:
                weak = {"kp_id": kp.id, "code": kp.code, "name": kp.name}
        if not weak:
            offer.eligible = True
            offer.caveat = "数据不足，仅供参考：找不到前测薄弱知识点"
            offer.guidance = "请打开「出题测练」按系统推荐的第一个目标开始。"
            return offer

    offer.weakest_kp_id = int(weak["kp_id"])
    offer.weakest_kp_code = weak["code"]
    offer.weakest_kp_name = weak["name"]
    q = pick_micro_question(offer.weakest_kp_id)
    if q:
        offer.question = q
    else:
        offer.caveat = (
            f"知识点 {offer.weakest_kp_name} 尚无已审练习题，"
            "请教师先审核题库；你仍可先读教材再回来。"
        )
        offer.confidence = confidence_from_evidence(1)
    return offer


def start_micro_paper(student_id: int, course_code: str | None = None) -> dict:
    """把破冰微题落成一张 purpose=icebreaker 的练习卷（走现有 quiz 通道）。"""
    from packages.core.db import dumps
    from packages.core.timeutil import now_str

    offer = evaluate(student_id, course_code)
    if not offer.eligible:
        return {"ok": False, "offer": offer.to_dict()}
    if not offer.question:
        return {"ok": False, "offer": offer.to_dict(),
                "error": offer.caveat or "没有可用微题"}

    qid = int(offer.question["id"])
    db = get_db()
    pid = db.execute(
        "INSERT INTO quiz_paper(student_id, purpose, scope_ref, question_ids, reasons,"
        " created_at) VALUES(?,?,?,?,?,?)",
        (student_id, "icebreaker",
         f"icebreaker:{offer.weakest_kp_code}",
         dumps([qid]),
         dumps([{"question_id": qid, "kind": "icebreaker",
                 "kind_label": "破冰微题",
                 "reason": f"前测薄弱点 {offer.weakest_kp_code}"}]),
         now_str()),
    )
    q = bank.get(qid)
    return {
        "ok": True,
        "paper_id": pid,
        "purpose": "icebreaker",
        "questions": [q.for_student()] if q else [offer.question],
        "reasons": [{"question_id": qid, "kind": "icebreaker",
                     "kind_label": "破冰微题",
                     "reason": offer.guidance}],
        "offer": offer.to_dict(),
        "note": "破冰微题只帮你进门，不计入排名，也不降低后续任务难度。",
    }
