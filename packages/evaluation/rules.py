"""确定性的量规计算、分配与验收。所有版本各自独立。"""
from secrets import SystemRandom

from .repository import RuleError
from .schema_v2 import assignments, decisions, plans, projects, reviews, versions

RUBRIC = [
    ["问题定义与需求拆解", 15, "照抄任务", "拆成子任务", "说明冲突与取舍"],
    ["方案选择的论证", 20, "罗列技术", "解释原因", "比较备选与舍弃理由"],
    ["工程实现质量", 20, "可运行", "可测试、可复现", "具备集成、回滚与监控"],
    ["结果的可信度", 25, "只报最佳结果", "有对照和重复", "说明失败案例与边界"],
    ["表达与答辩", 20, "照稿宣读", "讲清思路", "能回答未预设追问"],
]


def publish(repo, project_id, title, point, due, instructions, threshold=50, dims=None, source_task=None):
    repo.require("mentor", project_id)
    if dims is None:
        dims = RUBRIC
    if len(dims) != 5 or sum(d[1] for d in dims) != 100 or len({d[0].casefold() for d in dims}) != 5:
        raise RuleError("请填写五个不同的维度，权重合计必须为 100%。", 422)
    return repo.add(plans, dict(project_id=project_id, title=title, point=point,
        due=due, instructions=instructions, owner=repo.actor, source_task=source_task,
        rubric={"dims": dims, "threshold": threshold}), project_id, "发布里程碑")


def submit(repo, plan_id, number, summary, changes, files, url):
    task = repo.authorized_plan(plan_id, "student")
    project = repo.lock_team(task["project_id"])
    if project["representative"] != repo.actor:
        raise RuleError("请由团队提交人统一交付。", 403)
    if task["state"] not in ("open", "returned", "submitted") or number != task["revision"]:
        raise RuleError("版本已改变或已锁定送审，请刷新。")
    if number and not changes.strip():
        raise RuleError("请说明本次修改了什么。", 422)
    repo.advance(task, "submitted", "收件", bump=True)
    return repo.add(versions, dict(plan_id=plan_id, number=number + 1, summary=summary,
        changes=changes, files=files, repository_url=url, members=repo.members(project),
        submitted_by=repo.actor), project["id"], "追加交付版本")


def allocate(repo, task, version_id, first):
    count = 2 if first else 1
    pool = repo.pool(task, version_id)
    if len(pool) < count:
        raise RuleError("合格且未参与的评审人不足，请管理员补充授权。")
    for slot, person in enumerate(SystemRandom().sample(pool, count), 1 if first else 3):
        repo.add(assignments, dict(version_id=version_id, reviewer=person, slot=slot),
                 task["project_id"], "随机分配评审" if first else "追加第三评审")


def decide(repo, plan_id, number, action, note):
    task = repo.authorized_plan(plan_id, "mentor")
    if task["revision"] != number:
        raise RuleError("请核对当前最新版本。")
    version = repo.version(task)
    if action == "dispatch" and task["state"] == "submitted":
        repo.advance(task, "reviewing", "确认匿名摘要并送审")
        allocate(repo, task, version["id"], True)
        return
    if action == "accept" and task["state"] == "pending":
        repo.advance(task, "accepted", "导师确认验收")
    elif action == "return" and task["state"] in ("pending", "submitted"):
        if not note.strip():
            raise RuleError("请填写具体的退回原因。", 422)
        repo.advance(task, "returned", "退回补交")
    else:
        raise RuleError("此状态下不能执行该操作。")
    repo.add(decisions, dict(version_id=version["id"], actor=repo.actor,
        decision=action, note=note), task["project_id"], "记录导师决定")


def score(repo, assignment_id, entries):
    task = repo.active_review(assignment_id)
    dims = task["rubric"]["dims"]
    if len(entries) != len(dims):
        raise RuleError("请完成全部评分维度。", 422)
    # 条件更新锁住当前轮次。第三个名额只会在双评完成并产生分歧后创建，
    # 无需重算分差。状态、评分及审计同时提交，任一失败会全部回滚。
    third = task["slot"] == 3
    repo.advance(task, "pending" if third else task["state"], "登记独立评分")
    weighted = sum(d[1] * item["mark"] for d, item in zip(dims, entries))
    repo.add(reviews, dict(assignment_id=assignment_id, entries=entries, weighted=weighted),
             task["project_id"], "提交量规")
    if third:
        repo.log("待导师验收", task["id"], task["project_id"])
        return
    ratings = repo.weights(task["version_id"])
    if len(ratings) < 2:
        return
    if len(ratings) == 2 and abs(ratings[0] - ratings[1]) > task["rubric"]["threshold"]:
        allocate(repo, task, task["version_id"], False)
        repo.advance(task, "extra", "等待第三评审")
    else:
        repo.advance(task, "pending", "待导师验收")
