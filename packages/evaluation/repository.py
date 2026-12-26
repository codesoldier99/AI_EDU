"""数据仓储。调用方划分事务边界，角色范围和业务状态在写入前重新检查。"""
from contextlib import contextmanager

from sqlalchemy import and_, bindparam, delete, insert, select, update, func
from .schema_v3 import copies
from sqlalchemy.exc import IntegrityError

from .schema_v2 import (assignments, audit, contributions, decisions, defenses, feedback, grants,
                        now, plans, projects, records, reviews, versions)


def _conflict(project_id, subject):
    # 项目授权可能在分配后调整，取件与交卷时都要复核。
    other = grants.alias("project_role")
    return select(other.c.id).where(other.c.project_id == project_id,
        other.c.subject == subject, other.c.role.in_(("student", "mentor"))).exists()


def independent_reviewers(project_id):
    return select(grants.c.subject).where(
        grants.c.project_id == project_id, grants.c.role == "reviewer",
        ~_conflict(grants.c.project_id, grants.c.subject))


_INDEPENDENT = and_(assignments.c.reviewer != plans.c.owner,
                    assignments.c.reviewer != versions.c.submitted_by,
                    ~_conflict(plans.c.project_id, assignments.c.reviewer))

# 评审读取和写入共用同一权限条件。只选择当前版本标识，不读取成员或原件。
_REVIEW_TASK = (select(plans.c.id, plans.c.project_id, plans.c.revision, plans.c.state,
                       plans.c.owner, plans.c.rubric, versions.c.id.label("version_id"),
                       versions.c.number, assignments.c.reviewer, assignments.c.slot, grants.c.id.label("grant_id"),
                       _INDEPENDENT.label("independent"), reviews.c.id.label("review_id"))
    .select_from(assignments)
    .join(versions, versions.c.id == assignments.c.version_id)
    .join(plans, plans.c.id == versions.c.plan_id)
    .outerjoin(grants, and_(grants.c.project_id == plans.c.project_id,
                           grants.c.subject == assignments.c.reviewer, grants.c.role == "reviewer"))
    .outerjoin(reviews, reviews.c.assignment_id == assignments.c.id)
    .where(assignments.c.id == bindparam("job_key")))

_ADVANCE = (update(plans).where(plans.c.id == bindparam("task_id"),
            plans.c.state == bindparam("old_state"), plans.c.revision == bindparam("old_revision"))
            .values(state=bindparam("new_state"), revision=bindparam("new_revision")))
_WEIGHTS = (select(reviews.c.weighted)
            .join(assignments, reviews.c.assignment_id == assignments.c.id)
            .where(assignments.c.version_id == bindparam("version_key")))
_LOG = insert(audit)


class RuleError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


class Store:
    def __init__(self, db, actor):
        self.db, self.actor = db, actor
        self._audit_rows = None

    def rows(self, query):
        return [dict(row) for row in self.db.execute(query).mappings()]

    def one(self, table, key):
        record = self.db.execute(select(table).where(table.c.id == key)).mappings().first()
        if not record:
            raise RuleError("没有找到对应的记录。", 404)
        return dict(record)

    def log(self, action, target, project=None):
        row = dict(actor=self.actor, project_id=project, action=action, target=target, at=now())
        if self._audit_rows is None:
            self.db.execute(_LOG, row)
        else:
            self._audit_rows.append(row)

    @contextmanager
    def batch_audit(self):
        """仅合并同一请求的审计写入，提交前刷入同一事务。"""
        self._audit_rows = []
        try:
            yield
            if self._audit_rows:
                self.db.execute(_LOG, self._audit_rows)
        finally:
            self._audit_rows = None

    def add(self, table, data, project=None, action=None):
        try:
            key = self.db.execute(insert(table).values(**data)).inserted_primary_key[0]
        except IntegrityError as exc:
            raise RuleError("记录已更新，请刷新后查看最新状态。") from exc
        self.log(action or table.name, key, project)
        return key

    def scope(self, role):
        return select(grants.c.project_id).where(grants.c.subject == self.actor, grants.c.role == role)

    def require(self, role, project):
        if not self.db.scalar(self.scope(role).where(grants.c.project_id == project)):
            raise RuleError("当前身份无此项目的操作权限。", 403)

    def authorized_plan(self, key, role):
        task = self.one(plans, key)
        self.require(role, task["project_id"])
        if role == "mentor" and task["owner"] != self.actor:
            raise RuleError("仅负责此里程碑的导师可以操作。", 403)
        return task

    def active_review(self, key):
        row = self.db.execute(_REVIEW_TASK, {"job_key": key}).mappings().first()
        if row is None:
            raise RuleError("没有找到对应的记录。", 404)
        if row["reviewer"] != self.actor or not row["grant_id"] or not row["independent"]:
            raise RuleError("只能处理本人获授权的评审任务。", 403)
        expected_state = "extra" if row["slot"] == 3 else "reviewing"
        if row["number"] != row["revision"] or row["state"] != expected_state or row["review_id"]:
            raise RuleError("该任务已结束或暂停。")
        return row

    def lock_team(self, key):
        self.db.execute(update(projects).where(projects.c.id == key)
                        .values(team_revision=projects.c.team_revision))
        return self.one(projects, key)

    @staticmethod
    def members(project):
        old = project["members"]
        if old and isinstance(old[0], str) and project["code"] in ("DEMO-01", "DEMO-02"):
            return [dict(subject=k, label=label, duty=duty.split(" · ")[-1],
                         lead=k == project["representative"])
                    for (k, label), duty in zip([("student", "学生 A"), ("member", "学生 B")], old)]
        return old

    def team_limits(self, project_id):
        tasks = select(plans.c.id).where(plans.c.project_id == project_id)
        submitted = self.db.scalar(select(versions.c.id).where(
            versions.c.plan_id.in_(tasks)).limit(1))
        protected = self.db.scalars(select(contributions.c.subject).where(
            contributions.c.plan_id.in_(tasks)).distinct())
        return {"submitted": bool(submitted), "contributors": sorted(protected)}

    def reassign(self, project_id, revision, members, lead):
        self.require("mentor", project_id)
        current = self.lock_team(project_id)
        if current["team_revision"] != revision:
            raise RuleError("团队信息已有变化，请刷新后再操作。")
        students = set(self.db.scalars(select(grants.c.subject).where(
            grants.c.project_id == project_id, grants.c.role == "student")))
        chosen = {m["subject"] for m in members}
        removed, added = students - chosen, chosen - students
        if added or removed:
            limits = self.team_limits(project_id)
            if limits["submitted"]:
                raise RuleError("项目已有交付版本，只能调整职责和提交人。")
            if removed.intersection(limits["contributors"]):
                raise RuleError("已登记个人贡献的成员不能移出项目。")
            for subject in sorted(removed):
                self.db.execute(delete(grants).where(grants.c.project_id == project_id,
                    grants.c.role == "student", grants.c.subject == subject))
                self.log("移出项目成员", subject, project_id)
            for subject in sorted(added):
                self.db.execute(insert(grants).values(project_id=project_id, role="student", subject=subject))
                self.log("新增项目成员", subject, project_id)
        result = self.db.execute(update(projects).where(
            projects.c.id == project_id, projects.c.team_revision == revision
        ).values(members=members, representative=lead, team_revision=revision+1))
        if result.rowcount != 1:
            raise RuleError("团队信息已有变化，请刷新后再操作。")
        self.log("调整分工与提交人", project_id, project_id)

    def contribute(self, plan_id, number, work, evidence):
        task = self.authorized_plan(plan_id, "student")
        # 同成员调整串行化，避免移出学生后写入其贡献。
        self.lock_team(task["project_id"])
        self.require("student", task["project_id"])
        if task["state"] not in ("open", "submitted", "returned") or number != task["revision"]+1:
            raise RuleError("该版本已冻结，请刷新后确认下一版。")
        self.advance(task, task["state"], "登记版本贡献")
        key = self.db.scalar(select(contributions.c.id).where(contributions.c.plan_id == plan_id,
                  contributions.c.number == number, contributions.c.subject == self.actor))
        if key:
            self.db.execute(update(contributions).where(contributions.c.id == key)
                            .values(work=work, evidence=evidence, saved_at=now()))
            self.log("更新本人的贡献说明", key, task["project_id"])
        else:
            self.add(contributions, dict(plan_id=plan_id, number=number, subject=self.actor,
                     work=work, evidence=evidence), task["project_id"], "保存本人的贡献说明")

    def accepted(self, key):
        version = self.one(versions, key)
        task = self.authorized_plan(version["plan_id"], "mentor")
        if task["state"] != "accepted" or version["number"] != task["revision"]:
            raise RuleError("仅支持已验收的当前版本。")
        return task

    def advise(self, key, dimension, advice):
        task = self.accepted(key)
        if not 0 <= dimension < len(task["rubric"]["dims"]):
            raise RuleError("请选择本次量规中的维度。", 422)
        self.add(feedback, dict(version_id=key, dimension=dimension, advice=advice),
                 task["project_id"], "发布分维建议")

    def schedule(self, key, starts, ends, room, judge):
        task = self.accepted(key)
        project_id = task["project_id"]
        if not self.db.scalar(select(grants.c.id).where(grants.c.project_id == project_id,
                             grants.c.role == "judge", grants.c.subject == judge)):
            raise RuleError("请选择本项目授权的现场评委。", 422)
        # 排期跨项目检查资源，串行化并发写入。SQLite 在首次写时取得写锁。
        if self.db.dialect.name == "postgresql":
            from sqlalchemy import text
            self.db.execute(text("SELECT pg_advisory_xact_lock(2300501)"))
        self.advance(task, "accepted", "核对答辩排期")
        overlap = self.rows(select(defenses.c.room, defenses.c.judge, plans.c.project_id, plans.c.owner)
            .select_from(defenses).join(versions, versions.c.id == defenses.c.version_id)
            .join(plans, plans.c.id == versions.c.plan_id)
            .where(defenses.c.starts < ends, defenses.c.ends > starts))
        group = set(self.db.scalars(select(grants.c.subject).where(
            grants.c.project_id == project_id, grants.c.role == "student")))
        for other in overlap:
            if (other["room"].casefold() == room.casefold() or other["judge"] == judge
                    or other["owner"] == self.actor or other["project_id"] == project_id
                    or self.db.scalar(select(grants.c.id).where(grants.c.role == "student",
                        grants.c.project_id == other["project_id"], grants.c.subject.in_(group)).limit(1))):
                raise RuleError("场地、导师、现场评委或团队成员的时间冲突，请另选时段。")
        return self.add(defenses, dict(version_id=key, starts=starts, ends=ends, room=room,
                        judge=judge), project_id, "安排答辩")

    def sessions(self):
        return self.rows(select(defenses.c.id, defenses.c.room, defenses.c.starts, defenses.c.ends,
            plans.c.title, versions.c.number, versions.c.summary, records.c.mark)
            .select_from(defenses).join(versions, versions.c.id == defenses.c.version_id)
            .join(plans, plans.c.id == versions.c.plan_id)
            .outerjoin(records, records.c.defense_id == defenses.c.id)
            .where(defenses.c.judge == self.actor, plans.c.project_id.in_(self.scope("judge")))
            .order_by(defenses.c.starts))

    def record(self, key, mark, question, answer):
        session = self.one(defenses, key)
        if session["judge"] != self.actor:
            raise RuleError("仅指定的现场评委可以提交。", 403)
        version = self.one(versions, session["version_id"])
        task = self.authorized_plan(version["plan_id"], "judge")
        if task["state"] != "accepted" or version["number"] != task["revision"]:
            raise RuleError("该场次的验收版本已失效。")
        if now() < session["starts"]:
            raise RuleError("请等场次开始后再提交。")
        self.add(records, dict(defense_id=key, mark=mark, question=question, answer=answer),
                 task["project_id"], "提交独立答辩记录")

    def advance(self, task, state, action, *, bump=False):
        # 条件更新确保并发提交只产生一个新版本，失败时同事务的记录一起回滚。
        result = self.db.execute(_ADVANCE, dict(task_id=task["id"], old_state=task["state"],
            old_revision=task["revision"], new_state=state, new_revision=task["revision"] + int(bump)))
        if result.rowcount != 1:
            raise RuleError("其他操作已改变当前任务，请重新打开。")
        self.log(action, task["id"], task["project_id"])

    def version(self, task):
        row = self.db.execute(select(versions).where(
            versions.c.plan_id == task["id"], versions.c.number == task["revision"]
        )).mappings().first()
        if not row:
            raise RuleError("当前任务还没有交付版本。")
        return dict(row)

    def weights(self, version_id):
        return list(self.db.scalars(_WEIGHTS, {"version_key": version_id}))

    def ratings(self, version_id):
        return self.rows(select(reviews.c.weighted, reviews.c.entries)
            .join(assignments, reviews.c.assignment_id == assignments.c.id)
            .where(assignments.c.version_id == version_id).order_by(assignments.c.slot))

    def board(self, role):
        catalog = self.rows(select(projects).where(projects.c.id.in_(self.scope(role))))
        query = select(plans).where(plans.c.project_id.in_(self.scope(role)))
        if role == "mentor":
            query = query.where(plans.c.owner == self.actor)
        tasks = self.rows(query.order_by(plans.c.created_at.desc()))
        for project in catalog:
            project["members"] = self.members(project)
            project["can_submit"] = project.pop("representative") == self.actor
        for task in tasks:
            task.pop("owner")
        return {"projects": catalog, "tasks": tasks}

    def history(self, key, role):
        task = self.authorized_plan(key, role)
        history = self.rows(select(versions).where(versions.c.plan_id == key)
                            .order_by(versions.c.number.desc()))
        evidence = self.rows(select(contributions).where(contributions.c.plan_id == key))
        for item in history:
            item.pop("submitted_by")
            item["late"] = item["received_at"] > task["due"]
            item["files"] = [{"kind": f["kind"], "size": f["size"]} for f in item["files"]]
            decision = self.db.execute(select(decisions.c.decision, decisions.c.note,
                decisions.c.created_at).where(decisions.c.version_id == item["id"])).mappings().first()
            item["decision"] = dict(decision) if decision else None
            item["contributions"] = [r for r in evidence if r["number"] == item["number"]]
            item["feedback"] = self.rows(select(feedback.c.dimension, feedback.c.advice, feedback.c.at)
                .where(feedback.c.version_id == item["id"]).order_by(feedback.c.dimension))
            session = self.db.execute(select(defenses).where(defenses.c.version_id == item["id"])).mappings().first()
            item["defense"] = None
            if session:
                item["defense"] = {k: session[k] for k in ("starts", "ends", "room")}
                if role == "mentor":
                    item["defense"]["judge"] = session["judge"]
                    row = self.db.execute(select(records).where(
                        records.c.defense_id == session["id"])).mappings().first()
                    item["defense"]["record"] = dict(row) if row else None
            if role == "mentor" and ((decision and decision["decision"] != "privacy")
                                     or (not decision and task["state"] == "pending")):
                item["reviews"] = self.ratings(item["id"])
            if role == "student" and item["decision"] and item["decision"]["decision"] == "accept":
                item["decision"]["note"] = ""
        return history

    def assigned(self):
        # 独立投影：不返回项目键、学生、原始链接、其他评审或分配次序。
        count = select(func.count()).select_from(copies).where(
            copies.c.version_id == versions.c.id).correlate(versions).scalar_subquery()
        rows = self.rows(select(assignments.c.id, versions.c.summary, plans.c.rubric,count.label("pages"))
            .select_from(assignments)
            .join(versions, versions.c.id == assignments.c.version_id)
            .join(plans, plans.c.id == versions.c.plan_id)
            .outerjoin(reviews, reviews.c.assignment_id == assignments.c.id)
            .where(_INDEPENDENT, assignments.c.reviewer == self.actor, plans.c.project_id.in_(self.scope("reviewer")),
                   plans.c.revision == versions.c.number, plans.c.state.in_(["reviewing", "extra"]),
                   reviews.c.id.is_(None)))
        for row in rows:
            if not row["pages"]:
                row.pop("pages")
        return rows

    def events(self):
        return self.rows(select(audit.c.action, audit.c.at, audit.c.target, projects.c.code)
            .join(projects, audit.c.project_id == projects.c.id)
            .where(audit.c.project_id.in_(self.scope("admin")))
            .order_by(audit.c.at.desc()).limit(80))

    def pool(self, task, version_id):
        used = select(assignments.c.reviewer).where(assignments.c.version_id == version_id)
        submitter = select(versions.c.submitted_by).where(versions.c.id == version_id).scalar_subquery()
        return list(self.db.scalars(independent_reviewers(task["project_id"]).where(
            grants.c.subject != task["owner"], ~grants.c.subject.in_(used),
            grants.c.subject != submitter)))
