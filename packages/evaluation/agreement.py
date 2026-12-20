"""仅为相同两名评审完整交叉的作品集计算 ICC(A,1)，无单人统计。"""
import hashlib
import json
from fractions import Fraction

from sqlalchemy import select

from .repository import RuleError
from .schema_v2 import assignments, plans, reviews, versions


def icc_absolute(matrix):
    """行是作品，列是按评审身份对齐的首轮分数。输入用整数百分之一分。"""
    n = len(matrix)
    if n < 2 or any(len(row) != 2 or None in row for row in matrix):
        return None
    k = 2
    rows = [Fraction(sum(row), k) for row in matrix]
    cols = [Fraction(sum(column), n) for column in zip(*matrix)]
    mean = sum(rows) / n
    ms_rows = k * sum((r-mean)**2 for r in rows) / (n-1)
    ms_cols = n * sum((c-mean)**2 for c in cols) / (k-1)
    ms_error = sum((x-rows[i]-cols[j]+mean)**2 for i, row in enumerate(matrix)
                   for j, x in enumerate(row)) / ((n-1)*(k-1))
    denominator = ms_rows + (k-1)*ms_error + k*(ms_cols-ms_error)/n
    if denominator == 0:
        return None
    return float((ms_rows-ms_error)/denominator)


def summarize(items, threshold=50):
    n = len(items)
    complete = [marks for marks in items.values() if len(marks) == 2 and None not in marks.values()]
    value, reason = None, ""
    if len(complete) != n:
        reason = "有作品尚未收到两份初评，等待补齐。"
    elif n < 2:
        reason = "至少需要两份不同作品。"
    elif any(m.keys() != complete[0].keys() for m in complete):
        reason = "不同作品的初评人员组合不一致，无法按同一对评审计算。"
    else:
        value = icc_absolute([[m[k] for k in sorted(m)] for m in complete])
        if value is None:
            reason = "评分矩阵无法估计该系数。"
    gaps = [abs(a-b) for a, b in (m.values() for m in complete)]
    return dict(works=n, complete=len(complete), icc=value, reason=reason,
                threshold=threshold/100, above=sum(g > threshold for g in gaps),
                mean_gap=sum(gaps)/(100*len(gaps)) if gaps else None,
                max_gap=max(gaps)/100 if gaps else None,
                status="insufficient_data" if value is None else "ok")


def agreement(repo):
    if not repo.db.scalar(repo.scope("admin").limit(1)):
        raise RuleError("仅项目管理员可查看授权范围内的汇总。", 403)
    # 不使用按分差追加的第三份评分。退回、未送审和被替代的版本不进入本次计算。
    query = (select(plans.c.point, plans.c.rubric, plans.c.title, plans.c.source_task,
                    versions.c.id, assignments.c.reviewer, reviews.c.weighted)
        .select_from(plans).join(versions, versions.c.plan_id == plans.c.id)
        .join(assignments, assignments.c.version_id == versions.c.id)
        .outerjoin(reviews, reviews.c.assignment_id == assignments.c.id)
        .where(plans.c.project_id.in_(repo.scope("admin")), plans.c.revision == versions.c.number,
               plans.c.state.in_(["reviewing", "extra", "pending", "accepted"]), assignments.c.slot <= 2))
    groups = {}
    for row in repo.rows(query):
        raw = json.dumps(row["rubric"], sort_keys=True, ensure_ascii=False)
        key = (row["point"], row["source_task"] or row["title"], raw)
        items = groups.setdefault(key, {})
        items.setdefault(row["id"], {})[row["reviewer"]] = row["weighted"]
    return [dict(point=point, task=task, rubric=hashlib.sha256(raw.encode()).hexdigest()[:10],
                 **summarize(items, json.loads(raw)["threshold"]))
            for (point, task, raw), items in sorted(groups.items())]
