"""专周开张：核对知识点、登记学生、导入私有试卷与练习题草案。

对已在系统里的学生**只读不改**：他们的 klass 决定教师的数据权限（auth.py），
为一次专周去改班级字段，会让别的老师突然看不到自己的学生。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from packages.core.db import get_db
from packages.core.timeutil import now_str
from packages.exam import paper as exam_paper
from packages.exam import session as exam_session
from packages.graph import repo as graph_repo
from packages.quiz import bank
from packages.state import repo as state_repo

from .config import PRIVATE_DIR, PracticumSpec, RosterEntry

DEFAULT_KLASS = {"exp": "实验班", "ctrl": "对照班"}


@dataclass
class InitReport:
    missing_kps: list = field(default_factory=list)
    new_students: list = field(default_factory=list)
    existing_students: list = field(default_factory=list)
    papers: dict = field(default_factory=dict)        # role -> 结果说明
    practice_added: int = 0
    practice_note: str = ""
    warnings: list = field(default_factory=list)


def init(spec: PracticumSpec, roster: list[RosterEntry], import_papers: bool = True) -> InitReport:
    rep = InitReport()
    rep.missing_kps = [k for k in spec.kps if not graph_repo.get_kp_by_code(k)]
    if rep.missing_kps:
        rep.warnings.append("知识点在图谱里不存在，先 make seed：" + ", ".join(rep.missing_kps))
        return rep

    for e in roster:
        if state_repo.get_student_by_sid(e.sid):
            rep.existing_students.append(e.sid)
        else:
            state_repo.upsert_student(e.sid, e.name, cohort=spec.code, klass=DEFAULT_KLASS[e.klass])
            rep.new_students.append(e.sid)

    ensure_project(spec)

    if import_papers:
        for role, code in spec.papers.items():
            f = PRIVATE_DIR / "papers" / f"{code.lower()}.yaml"
            if not f.exists():
                rep.papers[role] = f"缺少私有试卷文件 {f.name}"
                continue
            if exam_paper.get_exam(code) and exam_paper.get_exam(code)["status"] != "draft":
                rep.papers[role] = "已发布（冻结），跳过"
                continue
            ps = exam_paper.import_paper(f)
            bad = [i for i in ps.items if (i.get("part") if isinstance(i, dict) else i.part) != "A"]
            if bad:
                # 前测/复检/后测题必须是 A 区（anchor）：否则会被导入日常练习池，等于提前泄题
                rep.warnings.append(f"{code} 有 {len(bad)} 道题不在 A 区，会进入练习池，请改为 part: A")
            rep.papers[role] = f"已导入 {len(ps.items)} 题 / {ps.total_score} 分"

    pf = PRIVATE_DIR / "practice.yaml"
    if pf.exists():
        rep.practice_added, rep.practice_note = import_practice(pf)
    else:
        rep.practice_note = "没有私有练习题文件，练习只用题库现有题与教师审核后的草案"
    return rep


def import_practice(path: Path) -> tuple[int, str]:
    """练习题入库。来源是模型起草的（origin=llm），**一律待审**，教师在题库页面确认后才会发给学生。"""
    import yaml

    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    n = 0
    for q in data.get("questions", []):
        kp = graph_repo.get_kp_by_code(q["kp"])
        if not kp:
            continue
        bank.add(kp_id=kp.id, stem=q["stem"], answer=str(q["answer"]), qtype=q.get("type", "choice"),
                 options=q.get("options") or [], keywords=q.get("keywords") or [],
                 rationale=(q.get("rationale") or "").strip(),
                 difficulty=float(q.get("difficulty", 0.4)),
                 origin=q.get("origin", "llm"), citations=q.get("citations") or [])
        n += 1
    return n, "origin=llm 的题已进入待审队列（教师端「题库与技能包」逐题确认）"


def issue_tickets(spec: PracticumSpec, roster: list[RosterEntry], role: str,
                  klasses: tuple[str, ...] = ("exp", "ctrl")) -> list[dict]:
    """只给名单内的学生签发某张卷的准考口令。"""
    code = spec.papers.get(role)
    e = exam_paper.get_exam(code) if code else None
    if not e:
        raise ValueError(f"试卷 {role}={code} 尚未导入")
    ids, by_id = [], {}
    for r in roster:
        if r.klass not in klasses:
            continue
        st = state_repo.get_student_by_sid(r.sid)
        if st:
            ids.append(st["id"])
            by_id[st["id"]] = r
    out = exam_session.issue_tickets(e["id"], student_ids=ids)
    for t in out:
        r = by_id[t["student_id"]]
        t.update({"sid": r.sid, "name": r.name, "klass": r.klass})
    return out


def ensure_project(spec: PracticumSpec) -> int:
    """把迁移任务登记成一个小项目：任务 -> 知识点映射由本规格给出（教师撰写），
    学生的练习选点就按"手上这个任务缺什么"拉取——与系统的拉取式范式一致，不另起炉灶。"""
    pid = graph_repo.upsert_project(spec.project_code, spec.name, "practicum", "",
                                    "专周迁移任务；任务-知识点映射由专周规格文件给出")
    for i, t in enumerate(spec.tasks):
        tid = graph_repo.upsert_task(pid, t.code, t.title or t.code, None, 0, i,
                                     f"学生仓库目录 {t.path}")
        kp = graph_repo.get_kp_by_code(t.kp)
        if kp:
            graph_repo.link_task_kp(tid, kp.id, "required", "teacher")
    return pid


def assign_batch(spec: PracticumSpec, roster: list[RosterEntry], idx: int) -> list[str]:
    """下发第 idx 批（从 1 开始）任务给实验班。只新增/刷新本批，不动其他批次的状态。"""
    if not spec.batches:
        raise ValueError("规格里没有 batches")
    if not 1 <= idx <= len(spec.batches):
        raise ValueError(f"批次应在 1–{len(spec.batches)} 之间")
    ensure_project(spec)
    db = get_db()
    codes = spec.batches[idx - 1]
    n = 0
    for e in roster:
        if e.klass != "exp":
            continue
        st = state_repo.get_student_by_sid(e.sid)
        if not st:
            continue
        for c in codes:
            t = graph_repo.get_task_by_code(c)
            db.execute(
                "INSERT INTO task_assignment(task_id, student_id, status, updated_at)"
                " VALUES(?,?,'doing',?) ON CONFLICT(task_id, student_id) DO UPDATE SET"
                " status='doing', updated_at=excluded.updated_at",
                (t.id, st["id"], now_str()))
            n += 1
    return codes
