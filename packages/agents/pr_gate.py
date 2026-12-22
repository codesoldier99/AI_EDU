"""PR 苏格拉底掌握关卡。

接受学生/PR 标识与代码 diff，生成 1 道针对真实理解的追问；
记录作答并标记 passed / needs_revision，防止「交了但不会」的 AI 代写代码蒙混过关。

命题：优先用配置好的 LLM；无 Key / 失败时走 packages.tools.code_socratic 确定性规则。
评价：始终用确定性关键词规则（铁律 3），模型只可润色反馈话术，不改通过与否。
"""
from __future__ import annotations

from dataclasses import dataclass, field

from packages.core.db import dumps, get_db, loads
from packages.core.models import Message, confidence_from_evidence
from packages.core.timeutil import now_str
from packages.llm import gateway
from packages.tools import code_socratic


@dataclass
class GateView(Message):
    id: int = 0
    course_code: str = ""
    student_sid: str = ""
    pr_ref: str = ""
    language: str = "python"
    pattern_hit: str = ""
    question: str = ""
    question_source: str = "rules"
    status: str = "open"
    student_answer: str = ""
    evaluation: dict = field(default_factory=dict)
    created_at: str = ""
    answered_at: str = ""
    closed_at: str = ""
    confidence: float = 0.0
    evidence_count: int = 0
    caveat: str = ""


def _row(r: dict) -> GateView:
    return GateView(
        id=r["id"], course_code=r.get("course_code") or "",
        student_sid=r.get("student_sid") or "", pr_ref=r.get("pr_ref") or "",
        language=r.get("language") or "python",
        pattern_hit=r.get("pattern_hit") or "",
        question=r.get("question") or "",
        question_source=r.get("question_source") or "rules",
        status=r.get("status") or "open",
        student_answer=r.get("student_answer") or "",
        evaluation=loads(r.get("evaluation") or "{}", {}),
        created_at=r.get("created_at") or "",
        answered_at=r.get("answered_at") or "",
        closed_at=r.get("closed_at") or "",
        confidence=confidence_from_evidence(1 if r.get("question") else 0),
        evidence_count=1 if r.get("question") else 0,
    )


def _llm_question(code: str, pattern_name: str, base_q: str) -> str | None:
    """有 Key 时让模型改写题面；失败返回 None。"""
    if gateway.is_degraded():
        return None
    excerpt = (code or "")[:1200]
    user = (
        f"- 意图：PR苏格拉底关卡\n"
        f"- 模式：{pattern_name}\n"
        f"- 底稿问题：{base_q}\n"
        f"- 代码片段：\n```\n{excerpt}\n```\n"
        f"请只输出一道简短中文追问，不要答案。"
    )
    try:
        resp = gateway.complete("pr_socratic", "你是代码审查助教，只出一道追问。", user,
                                max_tokens=200)
        text = (resp.text or "").strip()
        if len(text) >= 10:
            return text.split("\n")[0][:400]
    except Exception:
        return None
    return None


def open_gate(*, student_sid: str, pr_ref: str, diff_excerpt: str,
              course_code: str = "", language: str = "python") -> GateView:
    pattern_name, base_q = code_socratic.fallback_question(diff_excerpt, language)
    source = "rules"
    question = base_q
    llm_q = _llm_question(diff_excerpt, pattern_name, base_q)
    if llm_q:
        question = llm_q
        source = "llm"

    gid = get_db().execute(
        "INSERT INTO pr_socratic_gate(course_code, student_sid, pr_ref, language,"
        " diff_excerpt, pattern_hit, question, question_source, status, created_at)"
        " VALUES(?,?,?,?,?,?,?,?,?,?)",
        (course_code, student_sid, pr_ref, language,
         (diff_excerpt or "")[:8000], pattern_name, question, source,
         "open", now_str()),
    )
    return get_gate(gid)


def get_gate(gate_id: int) -> GateView:
    r = get_db().query_one("SELECT * FROM pr_socratic_gate WHERE id=?", (gate_id,))
    if not r:
        raise ValueError(f"关卡不存在：{gate_id}")
    return _row(r)


def answer_gate(gate_id: int, answer: str) -> GateView:
    g = get_gate(gate_id)
    if g.status != "open":
        raise ValueError(f"关卡已关闭（status={g.status}）")
    ev = code_socratic.evaluate_answer(answer, g.pattern_hit)
    status = "passed" if ev["passed"] else "needs_revision"
    # 可选：用模型润色反馈（不改 passed）
    if not gateway.is_degraded() and ev.get("feedback"):
        try:
            resp = gateway.complete(
                "pr_socratic_feedback",
                "你是助教，只润色反馈，不要改判定结果。",
                f"- 意图：PR关卡反馈润色\n- 判定：{status}\n- 底稿：{ev['feedback']}\n"
                f"- 学生作答：{(answer or '')[:500]}",
                max_tokens=200,
            )
            if resp.text and len(resp.text.strip()) > 8:
                ev = {**ev, "feedback": resp.text.strip()[:500], "feedback_source": "llm"}
        except Exception:
            pass
    now = now_str()
    get_db().execute(
        "UPDATE pr_socratic_gate SET student_answer=?, evaluation=?, status=?,"
        " answered_at=?, closed_at=? WHERE id=?",
        (answer or "", dumps(ev), status, now, now, gate_id),
    )
    return get_gate(gate_id)


def list_gates(*, student_sid: str | None = None, status: str | None = None,
               course_code: str | None = None, limit: int = 50) -> list[GateView]:
    sql = "SELECT * FROM pr_socratic_gate WHERE 1=1"
    params: list = []
    if student_sid:
        sql += " AND student_sid=?"
        params.append(student_sid)
    if status:
        sql += " AND status=?"
        params.append(status)
    if course_code:
        sql += " AND course_code=?"
        params.append(course_code)
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(int(limit))
    return [_row(r) for r in get_db().query(sql, params)]
