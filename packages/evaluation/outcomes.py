"""导师逐人确认、同事务登记出站、独立的研究导出投影。"""
import csv
import hashlib
import io
import json
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from uuid import uuid4

from sqlalchemy import select, update

from .repository import RuleError
from .schema_v1 import now
from .schema_v2 import assignments, contributions, decisions, feedback, grants, plans, projects, reviews, versions
from .schema_v3 import study_map
from .schema_v4 import outbox, results

POINTS = ("T3", "T4", "T5")
COLUMNS = ("研究代号", "测点", "量规代号", "评审人数", "维度1", "维度2", "维度3", "维度4", "维度5",
           "团队加权分", "个人确认分", "缺失原因")


def mean(values, scale=1):
    return (Decimal(sum(values)) / (len(values)*scale)).quantize(Decimal("0.00000001"),
                                                                 rounding=ROUND_HALF_UP)


def snapshot(repo, key):
    task = repo.accepted(key)
    version = repo.one(versions, key)
    project = repo.one(projects, task["project_id"])
    # 只有 v0.4 两组虚构样本的名单采用旧字符串格式，保持当初的代表身份。
    members = repo.members({**project, "members": version["members"], "representative": "student"})
    if not members or any(not isinstance(m, dict) or not m.get("subject") for m in members):
        raise RuleError("此版本没有可验证的成员快照，暂不能确认个人归属。")
    ratings = repo.ratings(key)
    if len(ratings) not in (2, 3) or not repo.db.scalar(select(decisions.c.id).where(
            decisions.c.version_id == key, decisions.c.decision == "accept")):
        raise RuleError("需要已完成的独立评审及本版验收记录。")
    return task, project, members, mean([r["weighted"] for r in ratings], 100)


def dashboard(repo):
    allowed = repo.scope("mentor")
    if not repo.db.scalar(allowed.limit(1)):
        raise RuleError("仅项目导师可查看成绩看板。", 403)
    tasks = select(plans.c.id).where(plans.c.project_id.in_(allowed), plans.c.owner == repo.actor)
    query = (select(plans.c.id, plans.c.project_id, plans.c.title, plans.c.point,
                    plans.c.state, plans.c.revision, plans.c.rubric, projects.c.team,
                    projects.c.code, projects.c.members, projects.c.representative,
                    versions.c.id.label("version"), versions.c.members.label("snapshot"))
             .select_from(plans).join(projects, projects.c.id == plans.c.project_id)
             .outerjoin(versions, (versions.c.plan_id == plans.c.id) & (versions.c.number == plans.c.revision))
             .where(plans.c.id.in_(tasks)).order_by(plans.c.created_at.desc()))
    saved = defaultdict(set)
    for task, number, subject in repo.db.execute(select(contributions.c.plan_id, contributions.c.number,
            contributions.c.subject).where(contributions.c.plan_id.in_(tasks))):
        saved[task, number].add(subject)
    accepted = (select(versions.c.id).join(plans, plans.c.id == versions.c.plan_id)
                .where(plans.c.id.in_(tasks), plans.c.state == "accepted", versions.c.number == plans.c.revision))
    ratings = defaultdict(list)
    for version, weighted, entries in repo.db.execute(select(assignments.c.version_id,
            reviews.c.weighted, reviews.c.entries).join(reviews, reviews.c.assignment_id == assignments.c.id)
            .where(assignments.c.version_id.in_(accepted))):
        ratings[version].append((weighted, entries))
    scores = {(v, s): value for v, s, value in repo.db.execute(select(results.c.version_id,
              results.c.subject, results.c.value).where(results.c.version_id.in_(accepted)))}
    rows = []
    for task in repo.rows(query):
        key = task["version"]
        marks = ratings[key]
        valid = len(marks) in (2, 3)
        number = task["revision"] or 1
        members = repo.members({**task, "members": task["snapshot"] or task["members"]})
        rows.append(dict(id=task["id"], project=task["project_id"], team=task["team"],
            title=task["title"], point=task["point"], state=task["state"], number=number,
            score=mean([w for w, _ in marks], 100) if valid else None,
            dimensions=[dict(name=d[0], value=mean([e[i]["mark"] for _, e in marks]))
                        for i, d in enumerate(task["rubric"]["dims"])] if valid else [],
            members=[dict(label=m["label"], duty=m["duty"],
                          recorded=m["subject"] in saved[task["id"], number],
                          value=scores.get((key, m["subject"]))) for m in members]))
    return rows


def allocation_view(repo, key):
    task, project, members, team = snapshot(repo, key)
    statuses = {r["subject"]: r for r in repo.rows(select(
        results.c.subject, results.c.version_id, results.c.value, results.c.rule,
        results.c.personal_feedback, outbox.c.status)
        .select_from(results).join(outbox, outbox.c.result_id == results.c.id)
        .where(results.c.project_id == project["id"], results.c.point == task["point"]))}
    rows = []
    for m in members:
        item = dict(subject=m["subject"], label=m["label"], duty=m["duty"], status="open")
        s = statuses.get(m["subject"])
        if s and s["version_id"] == key:
            item.update(value=s["value"], status=s["status"], rule=s["rule"],
                        personal_feedback=s["personal_feedback"])
        elif s:
            item["status"] = "occupied"
        rows.append(item)
    return dict(members=rows, team=team, point=task["point"])


def allocate(repo, key, items, rule):
    task, project, members, _ = snapshot(repo, key)
    requested = {i.member_key for i in items}
    permitted = {m["subject"] for m in members} & set(repo.db.scalars(select(grants.c.subject).where(
        grants.c.role == "student", grants.c.project_id == project["id"])))
    if not requested <= permitted or len(requested) != len(items):
        raise RuleError("成员必须在本版快照和本组授权中，且不能重复。", 422)
    repo.lock_team(project["id"])
    timestamp = now()
    for item in items:
        personal = item.personal_feedback.model_dump() if item.personal_feedback else None
        old = repo.db.execute(select(results).where(results.c.project_id == project["id"],
                results.c.point == task["point"], results.c.subject == item.member_key)).mappings().first()
        if old:
            if (old["version_id"] == key and old["value"] == item.value and old["rule"] == rule
                    and old["personal_feedback"] == personal):
                continue
            raise RuleError("此成员在本项目该测点已有确认分，不能重复确认或覆盖。")
        result_id = repo.add(results, dict(project_id=project["id"], version_id=key,
            subject=item.member_key, point=task["point"], value=item.value, rule=rule, actor=repo.actor,
            confirmed_at=timestamp, personal_feedback=personal), project["id"], "确认个人成绩归属")
        repo.add(outbox, dict(result_id=result_id, project_code=project["source_code"] or project["code"],
                 occurred_at=timestamp), project["id"], "登记待回传成绩")
    return allocation_view(repo, key)


def growth(repo):
    """学生个人档案。保留本人历次贡献，只展示当前验收版的成绩与公开建议。"""
    allowed = repo.scope("student")
    if not repo.db.scalar(allowed.limit(1)):
        raise RuleError("尚未获得学生项目授权。", 403)
    tasks = select(plans.c.id).where(plans.c.project_id.in_(allowed))
    work = defaultdict(list)
    for row in repo.rows(select(contributions.c.plan_id, contributions.c.number,
            contributions.c.work, contributions.c.evidence).where(
            contributions.c.plan_id.in_(tasks), contributions.c.subject == repo.actor)
            .order_by(contributions.c.number.desc())):
        work[row.pop("plan_id")].append(row)
    accepted = select(versions.c.id).join(plans, plans.c.id == versions.c.plan_id).where(
        plans.c.id.in_(tasks), plans.c.state == "accepted", versions.c.number == plans.c.revision)
    advice = defaultdict(list)
    for version, dimension, text in repo.db.execute(select(feedback.c.version_id,
            feedback.c.dimension, feedback.c.advice).where(feedback.c.version_id.in_(accepted))
            .order_by(feedback.c.dimension)):
        advice[version].append((dimension, text))
    query = (select(plans.c.id, plans.c.project_id, plans.c.point, plans.c.title, plans.c.state,
                    plans.c.revision, plans.c.rubric, versions.c.id.label("version"),
                    results.c.value, results.c.confirmed_at, results.c.personal_feedback)
             .select_from(plans).outerjoin(versions, (versions.c.plan_id == plans.c.id)
                 & (plans.c.revision == versions.c.number) & (plans.c.state == "accepted"))
             .outerjoin(results, (results.c.version_id == versions.c.id)
                 & (results.c.subject == repo.actor) & (results.c.project_id == plans.c.project_id)
                 & (results.c.point == plans.c.point))
             .where(plans.c.id.in_(tasks)).order_by(plans.c.point, plans.c.due))
    rows = repo.rows(query)
    for row in rows:
        dims = row.pop("rubric")["dims"]
        row["feedback"] = [dict(name=dims[i][0], text=t) for i, t in advice[row.pop("version")]]
        row["work"] = work[row["id"]]
    return rows


def student_result(repo, key):
    v = repo.one(versions, key)
    repo.authorized_plan(v["plan_id"], "student")
    row = repo.db.execute(select(results.c.point, results.c.value, results.c.confirmed_at,
                                 results.c.personal_feedback)
        .where(results.c.version_id == key, results.c.subject == repo.actor)).mappings().first()
    return dict(row) if row else None


def queue(repo, pending=False):
    if not repo.db.scalar(repo.scope("admin").limit(1)):
        raise RuleError("仅授权项目管理员可处理回传。", 403)
    query = select(outbox.c.id, outbox.c.status, outbox.c.attempts, outbox.c.delivered_at,
        outbox.c.last_attempt, results.c.point, results.c.project_id, projects.c.code, outbox.c.project_code
    ).select_from(outbox).join(results, results.c.id == outbox.c.result_id).join(
        projects, projects.c.id == results.c.project_id
    ).where(results.c.project_id.in_(repo.scope("admin"))).order_by(outbox.c.occurred_at.desc(),outbox.c.id)
    if pending:
        query = query.add_columns(results.c.subject, results.c.value,
                  outbox.c.occurred_at).where(outbox.c.status != "delivered").order_by(None).order_by(
                  outbox.c.attempts, outbox.c.occurred_at, outbox.c.id).limit(100)
    return repo.rows(query)


def acknowledge(repo, batch, verified):
    for row in batch:
        status = "delivered" if row["id"] in verified else "retry"
        stamp = now()
        updated = repo.db.execute(update(outbox).where(outbox.c.id == row["id"],
            outbox.c.status != "delivered").values(status=status, attempts=outbox.c.attempts+1,
            last_attempt=stamp, delivered_at=stamp if status == "delivered" else None))
        if updated.rowcount:
            repo.log("回传已核对" if status == "delivered" else "回传待重试", row["id"], row["project_id"])


def export_rows(repo, study, point):
    if point not in (*POINTS, "all"):
        raise RuleError("测点只能选择 T3、T4、T5 或全部。", 422)
    allowed = repo.scope("study_export")
    if not repo.db.scalar(allowed.limit(1)):
        raise RuleError("当前身份没有研究导出授权。", 403)
    members = repo.rows(select(grants.c.project_id, grants.c.subject, study_map.c.code)
        .select_from(grants).outerjoin(study_map, (study_map.c.subject == grants.c.subject) &
            (study_map.c.study == study)).where(grants.c.role == "student",grants.c.project_id.in_(allowed)))
    if any(not m["code"] for m in members):
        raise RuleError("研究映射不完整，请先核实参与名单。")
    index = defaultdict(set)
    for m in members:
        index[m["project_id"]].add(m["subject"])
    states = defaultdict(set)
    for task in repo.rows(select(plans.c.project_id, plans.c.point, plans.c.state)
                           .where(plans.c.project_id.in_(allowed))):
        for subject in index[task["project_id"]]:
            states[subject,task["point"]].add(task["state"])
    # 单次读取分数，不将姓名、原话、链接、项目名、贡献说明或评审身份放进导出。
    data = defaultdict(dict)
    query = (select(results.c.project_id,results.c.subject,results.c.point,results.c.value,results.c.id,
                    plans.c.rubric,reviews.c.entries,reviews.c.weighted)
        .select_from(results).join(versions,versions.c.id == results.c.version_id)
        .join(plans,plans.c.id == versions.c.plan_id).join(assignments,assignments.c.version_id == versions.c.id)
        .join(reviews,reviews.c.assignment_id == assignments.c.id)
        .where(results.c.project_id.in_(allowed),plans.c.state == "accepted",plans.c.revision == versions.c.number))
    for row in repo.rows(query):
        if row["subject"] in index[row["project_id"]]:
            data[row["subject"],row["point"]].setdefault(row["id"],[]).append(row)
    rows = []
    for code, subject in sorted({(m["code"],m["subject"]) for m in members}):
        for t in POINTS if point == "all" else (point,):
            records = data[subject,t]
            flags = states[subject,t]
            if len(records) != 1:
                reason = ("多项目待核对" if records else "待确认个人归属" if "accepted" in flags else
                          "待验收" if "pending" in flags else "评审中" if flags & {"reviewing","extra"} else
                          "待送审" if "submitted" in flags else "待补交" if "returned" in flags else
                          "未提交" if flags else "未安排")
                rows.append([code,t]+[""]*9+[reason])
                continue
            rr = next(iter(records.values()))
            if len(rr) not in (2,3):
                rows.append([code,t]+[""]*9+["评分不完整"])
                continue
            raw = json.dumps(rr[0]["rubric"],sort_keys=True,ensure_ascii=False).encode()
            rubric = "Q-"+hashlib.sha256(raw).hexdigest()[:10]
            scores = [mean([r["entries"][i]["mark"] for r in rr]) for i in range(5)]
            rows.append([code,t,rubric,len(rr),*scores,mean([r["weighted"] for r in rr],100),
                         rr[0]["value"],""])
    return rows


def csv_bytes(repo, study, point):
    rows = export_rows(repo, study, point)
    buf = io.StringIO(newline="")
    writer = csv.writer(buf)
    writer.writerow(COLUMNS)
    writer.writerows(rows)
    event = str(uuid4())
    for project in repo.db.scalars(repo.scope("study_export")):
        repo.log("导出研究表 "+point, event, project)
    return buf.getvalue().encode("utf-8-sig")
