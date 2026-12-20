"""50 个模拟项目，每轮每个项目各送审一份，预置首轮两人分配。"""
import io
import random
from collections import Counter
from uuid import uuid4

from PIL import Image
from sqlalchemy import insert, select

from packages.evaluation.rules import RUBRIC
from packages.evaluation.schema_v2 import assignments, audit, grants, plans, projects, reviews, versions
from packages.evaluation.schema_v3 import copies

USERS = tuple(f"reviewer-{n:03}" for n in range(100))
GROUPS = len(USERS) // 2
RUBRIC_SNAPSHOT = {"dims": RUBRIC, "threshold": 50}


def uid():
    return str(uuid4())


def label(turn, team):
    return f"匿名测试样本 {turn:02}-{team:02}，附单页模拟材料。"


def mark(team, slot):
    return 4 if team % 5 == 0 and slot == 2 else 3


def entries(value):
    return [dict(mark=value, reason=f"合成评分示例，依据材料第 {i} 项给分。")
            for i in range(1, 6)]


def fixture(engine, rounds):
    pages = {}
    with engine.begin() as db:
        for team in range(GROUPS):
            project = uid()
            student = f"member-{team:02}"
            db.execute(insert(projects), dict(id=project, code=f"TEST-{team:02}",
                title="并发测试", team=f"小组 {team:02}", members=[dict(subject=student, lead=True)],
                representative=student))
            db.execute(insert(grants), [dict(project_id=project, subject=user, role=role)
                for role, user in [("student", student), ("mentor", "mentor"),
                                   *(("reviewer", u) for u in USERS)]])
            for turn in range(1, rounds+1):
                plan, version = uid(), uid()
                summary = label(turn, team)
                db.execute(insert(plans), dict(id=plan, project_id=project, title=f"测试 {turn}",
                    point="T3", instructions="按量规独立评分", owner="mentor", revision=1,
                    due="2030-01-01T00:00:00.000+00:00", state="reviewing", rubric=RUBRIC_SNAPSHOT))
                db.execute(insert(versions), dict(id=version, plan_id=plan, number=1, summary=summary,
                    changes="", files=[], repository_url="", members=[], submitted_by=student))
                db.execute(insert(assignments), [dict(version_id=version, slot=k+1,
                    reviewer=USERS[team*2+k]) for k in range(2)])
                # 唯一、可复现的灰度噪声页，便于按字节校验响应是否串件。
                buf = io.BytesIO()
                raw = random.Random(summary).randbytes(256*256)
                Image.frombytes("L", (256, 256), raw).save(buf, format="PNG")
                pages[summary] = buf.getvalue()
                db.execute(insert(copies), dict(version_id=version, position=0, page=1,
                    masks=[], image=pages[summary], approved_by="mentor"))
    return pages


def check_database(engine, rounds):
    expected = {label(t, g): g for t in range(1, rounds+1) for g in range(GROUPS)}
    wanted = {(name, slot) for name, g in expected.items()
              for slot in ([1, 2, 3] if g % 5 == 0 else [1, 2])}
    with engine.connect() as db:
        rows = db.execute(select(versions.c.summary, assignments.c.slot, assignments.c.reviewer,
            reviews.c.id, reviews.c.weighted, reviews.c.entries).select_from(versions)
            .join(assignments).outerjoin(reviews)).all()
        states = Counter(db.scalars(select(plans.c.state)))
        logs = Counter(db.execute(select(audit.c.actor, audit.c.target)
                                  .where(audit.c.action == "提交量规")).all())
    scores = Counter((r.reviewer, r.id) for r in rows if r.id)
    seen = {(r.summary, r.slot) for r in rows if r.id}
    invalid = 0
    for r in rows:
        team = expected.get(r.summary, -1)
        value = mark(team, r.slot)
        pair = USERS[2*team:2*team+2]
        allowed = (r.reviewer in USERS and r.reviewer not in pair if r.slot == 3
                   else r.slot in (1, 2) and len(pair) == 2 and r.reviewer == pair[r.slot-1])
        if not allowed or r.weighted != 100*value or r.entries != entries(value):
            invalid += 1
    return dict(expected_scores=len(wanted), scores=scores.total(), third=sum(r.slot == 3 for r in rows),
                score_audits=logs.total(), states=dict(states), missing=len(wanted-seen),
                unexpected=len(seen-wanted), duplicates=scores.total()-len(seen), invalid=invalid,
                ok=(len(rows) == len(wanted) and seen == wanted and not invalid
                    and states == {"pending": len(expected)} and logs == scores))
