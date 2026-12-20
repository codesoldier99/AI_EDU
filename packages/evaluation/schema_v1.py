"""首版表定义，作为 Alembic 0001 的快照。后续变动另写迁移。"""
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Column, ForeignKey, Integer, MetaData, String, Table, Text, UniqueConstraint

schema = MetaData()
def uid():
    return str(uuid4())


def now():
    # 全部持久化时间统一为 UTC，浏览器按本地时区展示。
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def pk():
    return Column("id", String(36), primary_key=True, default=uid)


def link(name, to):
    return Column(name, String(36), ForeignKey(to + ".id"), nullable=False, index=True)


projects = Table("ev_project", schema, pk(),
    Column("code", String(64), nullable=False, unique=True),
    Column("title", String(100), nullable=False),
    Column("team", String(80), nullable=False),
    Column("members", JSON, nullable=False),
    Column("representative", String(96), nullable=False))

grants = Table("ev_role_grant", schema, pk(), link("project_id", "ev_project"),
    Column("subject", String(96), index=True, nullable=False),
    Column("role", String(20), nullable=False),
    UniqueConstraint("project_id", "subject", "role"))

plans = Table("ev_plan", schema, pk(), link("project_id", "ev_project"),
    Column("title", String(80), nullable=False),
    Column("instructions", Text, nullable=False),
    Column("point", String(2), nullable=False),
    Column("due", String(32), nullable=False),
    Column("rubric", JSON, nullable=False),
    Column("owner", String(96), nullable=False),
    Column("state", String(24), nullable=False, default="open"),
    Column("revision", Integer, nullable=False, default=0),
    Column("created_at", String(32), nullable=False, default=now))

versions = Table("ev_version", schema, pk(), link("plan_id", "ev_plan"),
    Column("number", Integer, nullable=False),
    Column("summary", Text, nullable=False),
    Column("changes", Text, nullable=False),
    Column("files", JSON, nullable=False),
    Column("repository_url", Text, nullable=False),
    Column("members", JSON, nullable=False),
    Column("received_at", String(32), nullable=False, default=now),
    Column("submitted_by", String(96), nullable=False),
    UniqueConstraint("plan_id", "number"))

assignments = Table("ev_assignment", schema, pk(), link("version_id", "ev_version"),
    Column("reviewer", String(96), nullable=False, index=True),
    Column("slot", Integer, nullable=False),
    UniqueConstraint("version_id", "slot"), UniqueConstraint("version_id", "reviewer"))

reviews = Table("ev_review", schema, pk(), link("assignment_id", "ev_assignment"),
    Column("entries", JSON, nullable=False),
    Column("weighted", Integer, nullable=False),
    Column("created_at", String(32), nullable=False, default=now),
    UniqueConstraint("assignment_id"))

decisions = Table("ev_decision", schema, pk(), link("version_id", "ev_version"),
    Column("actor", String(96), nullable=False),
    Column("decision", String(32), nullable=False),
    Column("note", Text, nullable=False),
    Column("created_at", String(32), nullable=False, default=now),
    UniqueConstraint("version_id"))

audit = Table("ev_audit", schema, pk(),
    Column("actor", String(96), nullable=False),
    Column("project_id", String(36), index=True),
    Column("action", String(64), nullable=False),
    Column("target", String(96), nullable=False),
    Column("at", String(32), nullable=False, default=now))
