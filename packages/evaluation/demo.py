"""仅供本机演示的新库初始数据，不访问原平台或实际教学数据。"""
from datetime import datetime, timedelta, timezone

from functools import lru_cache
from pathlib import Path
from uuid import uuid4
from secrets import token_hex

import yaml
import csv
import io
import re
from sqlalchemy import Column, MetaData, String, Table, select

from .repository import RuleError, Store
from .rules import publish, submit
from .schema_v2 import grants, projects
from .schema_v3 import study_map

STUDY = "demo-edu03"
DEMO_SIDS = {"student": "EV-S01", "member": "EV-S02", "third": "EV-S03"}

IDENTITIES = {
    "mentor": ("导师 · 林老师", "mentor"),
    "student": ("学生 A", "student"),
    "member": ("学生 B", "student"),
    "third": ("学生 C", "student"),
    "alpha": ("评审 A", "reviewer"),
    "beta": ("评审 B", "reviewer"),
    "gamma": ("评审 C", "reviewer"),
    "judge": ("现场评委 · 周老师", "judge"),
    "admin": ("管理员", "admin"),
    "research": ("研究员 · 数据导出", "study_export"),
}


@lru_cache(maxsize=1)
def catalog():
    root = Path(__file__).resolve().parents[2] / "data" / "seed"
    result = []
    for file in ("projects.yaml", "projects_dac.yaml"):
        for p in yaml.safe_load((root / file).read_text("utf-8"))["projects"]:
            tasks = []
            for row in p["tasks"]:
                code, name, parent, flag, *_ = [s.strip() for s in row.split("|")]
                tasks.append(dict(code=code, name=name, parent=parent, milestone=flag == "1"))
            result.append(dict(code=p["code"], title=p["name"], tasks=tasks))
    return result


def require_mentor(repo):
    if repo.actor != "mentor" or not repo.db.scalar(repo.scope("mentor").limit(1)):
        raise RuleError("仅演示导师可维护团队。", 403)


students = Table("ev_demo_student", MetaData(),
    Column("sid", String(7), primary_key=True),
    *(Column(field, String(40), nullable=False) for field in ("name", "cohort", "klass")))


def directory(db):
    return {row.sid: dict(row) for row in db.execute(select(students).order_by(students.c.sid)).mappings()}


def labels(db):
    return {**{k: IDENTITIES[k][0] for k in DEMO_SIDS},
            **{sid: f"{r['name']} · {sid}" for sid, r in directory(db).items()}}


def import_students(repo, text, confirm):
    require_mentor(repo)
    seen = set(directory(repo.db))
    rows = []
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    try:
        if next(reader, None) != ["学号", "姓名", "年级", "班级"]:
            raise RuleError("请使用模板表头和 UTF-8 编码。", 422)
        for row in reader:
            if not row:
                continue
            prefix = f"第 {reader.line_num} 行"
            if len(row) != 4 or any(not 1 <= len(v.strip()) <= 40 or not v.isprintable()
                                    or v.strip()[0] in "=+-@" for v in row):
                raise RuleError(prefix+"请填写四列有效文本，每列最多 40 字。", 422)
            sid, name, cohort, klass = map(str.strip, row)
            if not re.fullmatch(r"EV-D[0-9]{3}", sid):
                raise RuleError(prefix+"请使用 EV-D 加三位数字的虚构学号。", 422)
            if sid in seen:
                raise RuleError(prefix+"学号已存在或在文件内重复。", 422)
            seen.add(sid)
            rows.append(dict(sid=sid, name=name, cohort=cohort, klass=klass))
    except csv.Error as exc:
        raise RuleError("CSV 格式错误，请检查引号和分隔符。", 422) from exc
    if not 1 <= len(rows) <= 100:
        raise RuleError("每次请导入 1 至 100 人。", 422)
    if confirm:
        for row in rows:
            repo.add(students, row, action="导入演示学生")
            repo.add(study_map, dict(study=STUDY, subject=row["sid"], code="R-"+token_hex(10)),
                     action="生成受限研究代号")
    return rows


def roster(duties, lead, db=None):
    names = labels(db) if db is not None else {k: IDENTITIES[k][0] for k in DEMO_SIDS}
    if lead not in duties or any(key not in names for key in duties):
        raise RuleError("请从团队学生中指定一名提交人。", 422)
    return [dict(subject=k, label=names[k], duty=v, lead=k == lead)
            for k, v in duties.items()]


def new_project(repo, title, team, source_code, duties, lead):
    require_mentor(repo)
    if source_code:
        source = next((p for p in catalog() if p["code"] == source_code), None)
        if not source:
            raise RuleError("找不到该来源项目。", 422)
        title = source["title"]
    if not title:
        raise RuleError("请输入项目名称。", 422)
    members = roster(duties, lead, repo.db)
    code = "LOCAL-" + uuid4().hex[:10].upper()
    key = repo.add(projects, dict(code=code, title=title, team=team, representative=lead,
                   source_code=source_code or None, members=members), action="创建项目")
    repo.log("导师立项与分工", key, key)
    for who, (_, role) in IDENTITIES.items():
        if role != "student" or who in duties:
            repo.add(grants, dict(subject=who, role=role, project_id=key), key, "分配演示角色")
    for who in duties.keys() - DEMO_SIDS.keys():
        repo.add(grants, dict(subject=who, role="student", project_id=key), key, "分配演示角色")
    return key


def seed(engine):
    students.create(engine, checkfirst=True)
    with engine.begin() as db:
        admin = Store(db, "admin")
        for subject in DEMO_SIDS:
            if not db.scalar(select(study_map.c.id).where(study_map.c.study == STUDY,
                                                        study_map.c.subject == subject)):
                admin.add(study_map, dict(study=STUDY, subject=subject, code="R-"+token_hex(10)),
                          action="生成受限研究代号")
        existing = list(db.scalars(select(projects.c.id)))
        if existing:
            # v0.4 的演示项目缺少单独的现场评委。保留所有旧交付的原始成员快照。
            for key in existing:
                if not db.scalar(select(grants.c.id).where(grants.c.project_id == key,
                                                           grants.c.role == "study_export")):
                    admin.add(grants, dict(subject="research", role="study_export", project_id=key),
                              key, "分配演示研究权限")
                if not db.scalar(select(grants.c.id).where(grants.c.project_id == key,
                                                           grants.c.role == "judge")):
                    admin.add(grants, dict(subject="judge", role="judge", project_id=key),
                              key, "分配现场评委")
            return
        admin, mentor, student = (Store(db, who) for who in ("admin", "mentor", "student"))
        for i, (name, team) in enumerate([
            ("自习室余位看板", "林间小组"), ("图书馆导览助手", "拾光小组"),
        ]):
            key = admin.add(projects, dict(code=f"DEMO-0{i+1}", title=name, team=team,
                representative="student", members=roster({"student": "方案与交付", "member": "验证与记录"}, "student")),
                action="创建虚构项目")
            for who, (_, role) in IDENTITIES.items():
                if who == "third":
                    continue
                admin.add(grants, dict(subject=who, role=role, project_id=key), key, "分配演示角色")
            def due(days):
                return (datetime.now(timezone.utc) + timedelta(days=days)).replace(
                    hour=10, minute=0, second=0, microsecond=0).isoformat(timespec="milliseconds")
            if i == 0:
                publish(mentor, key, "原型与异常验证", "T3", due(7),
                        "比较两种余位上报方案，提交延迟记录，并解释断网时如何提示使用者。")
                publish(mentor, key, "系统集成报告", "T4", due(18),
                        "说明模块边界、集成步骤及未覆盖的场景。")
            else:
                plan = publish(mentor, key, "检索方案对比", "T3", due(3),
                               "对照两种检索方式，解释失败情形并附匿名问答。")
                submit(student, plan, 0,
                       "对比按楼层筛选与按书号检索，三轮各查 10 本，命中 8、9、8 本。临时移架会导致失败。问答：如何处理位置过期？答：标明上次同步时间，并允许上报纠错。",
                       "", [], "")
