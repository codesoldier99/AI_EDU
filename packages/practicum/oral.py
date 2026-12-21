"""口述抽审：解释层的随机抽样与记分。

抽样必须**事先不可预知、事后可复算**：
- 种子 = sha256(专周代码 | 教师当场给出的盐 | 学号)。盐在抽签当天才公布，学生无法提前猜；
- 盐与抽样结果写进事件流（event_type='oral_sampled'），任何人拿同一个盐都能复算出同一份名单。

记分写 event_type='oral_audit'，**is_correct=NULL**：解释层是审计，不直接改掌握度；
"讲不清则回退"是四层认定视图在导出时算出来的结论，不是对 mastery_state 的改写（铁律 1、6）。

评分人看不到系统对该知识点的认定结果（抽审单只列学号、知识点、该生提交的代码路径），
否则解释层与其他三层就不再独立。
"""
from __future__ import annotations

import hashlib
import random
from dataclasses import dataclass

from packages.core.db import get_db
from packages.graph import repo as graph_repo
from packages.state import repo as state_repo
from packages.state import tracker

from .config import PracticumSpec, RosterEntry

PASS_SCORE = 3        # 0–4 量表，>=3 记为讲清楚


@dataclass
class OralPick:
    sid: str
    kp: str
    task: str
    path: str


def _rng(spec_code: str, salt: str, sid: str) -> random.Random:
    h = hashlib.sha256(f"{spec_code}|{salt}|{sid}".encode()).hexdigest()
    return random.Random(int(h[:16], 16))


def submitted_kps(spec: PracticumSpec, sid: str) -> list[str]:
    """该生有迁移任务判分记录的知识点（只抽他真正交过代码的，口述针对的是"他自己的代码"）。"""
    st = state_repo.get_student_by_sid(sid)
    if not st:
        return []
    rows = get_db().query(
        "SELECT DISTINCT source_ref FROM learning_event WHERE student_id=? AND source='practicum'"
        " AND event_type='lab' AND source_ref LIKE ?", (st["id"], f"practicum:{spec.code}#%"))
    tasks = {r["source_ref"].split("#task:")[1].split("#")[0] for r in rows}
    return [t.kp for t in spec.tasks if t.code in tasks]


def sample(spec: PracticumSpec, roster: list[RosterEntry], salt: str,
           k: int | None = None, write: bool = True) -> list[OralPick]:
    if not salt.strip():
        raise ValueError("抽样必须给出盐（建议用抽签当天现场掷骰或随机报出的数字）")
    k = k or spec.oral_per_student
    picks: list[OralPick] = []
    for e in sorted(roster, key=lambda x: x.sid):
        if e.klass != "exp":
            continue
        pool = sorted(submitted_kps(spec, e.sid)) or sorted(spec.kps)
        chosen = _rng(spec.code, salt, e.sid).sample(pool, min(k, len(pool)))
        for kp in sorted(chosen):
            t = spec.task_for_kp(kp)
            picks.append(OralPick(e.sid, kp, t.code if t else "", t.path if t else ""))
    if write:
        _record_sample(spec, picks, salt)
    return picks


def _record_sample(spec: PracticumSpec, picks: list[OralPick], salt: str) -> None:
    db = get_db()
    for p in picks:
        st = state_repo.get_student_by_sid(p.sid)
        kp = graph_repo.get_kp_by_code(p.kp)
        if not st or not kp:
            continue
        ref = f"practicum:{spec.code}#oral-sample:{salt}"
        if db.query_one("SELECT id FROM learning_event WHERE student_id=? AND kp_id=? AND source_ref=?",
                        (st["id"], kp.id, ref)):
            continue
        tracker.record(student_id=st["id"], event_type="oral_sampled", kp_id=kp.id,
                       is_correct=None, source="practicum", source_ref=ref,
                       payload={"salt": salt, "task": p.task})


def record_score(spec: PracticumSpec, sid: str, kp_code: str, score: int, rater: str,
                 question: str = "", note: str = "") -> int:
    if int(score) != score or not 0 <= int(score) <= 4:
        raise ValueError("口述得分应为 0–4 的整数")
    if not rater.strip():
        raise ValueError("必须写明评分人（工号）")
    st = state_repo.get_student_by_sid(sid)
    kp = graph_repo.get_kp_by_code(kp_code)
    if not st or not kp:
        raise ValueError(f"系统里没有学生 {sid} 或知识点 {kp_code}")
    sampled = bool(get_db().query_one(
        "SELECT id FROM learning_event WHERE student_id=? AND kp_id=? AND event_type='oral_sampled'"
        " AND source_ref LIKE ?", (st["id"], kp.id, f"practicum:{spec.code}#%")))
    tr = tracker.record(
        student_id=st["id"], event_type="oral_audit", kp_id=kp.id, is_correct=None,
        source="practicum", source_ref=f"practicum:{spec.code}#oral:{rater}",
        payload={"score": int(score), "passed": int(score) >= PASS_SCORE, "rater": rater,
                 "question": question[:200], "note": note[:300], "sampled": sampled},
    )
    return tr.event_id
