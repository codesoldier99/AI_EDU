"""第二版快照。复制旧元数据，避免在全新数据库上改动 0001 的建表结果。"""
from sqlalchemy import Column, Integer, MetaData, String, Table, Text, UniqueConstraint

from .schema_v1 import link, now, pk, schema as original

schema = MetaData()
for table in original.sorted_tables:
    table.to_metadata(schema)
projects = schema.tables["ev_project"]
plans = schema.tables["ev_plan"]
grants = schema.tables["ev_role_grant"]
versions = schema.tables["ev_version"]
assignments = schema.tables["ev_assignment"]
reviews = schema.tables["ev_review"]
decisions = schema.tables["ev_decision"]
audit = schema.tables["ev_audit"]

projects.append_column(Column("source_code", String(64)))
projects.append_column(Column("team_revision", Integer, nullable=False, server_default="1"))
plans.append_column(Column("source_task", String(256)))

contributions = Table("ev_contribution", schema, pk(), link("plan_id", "ev_plan"),
    Column("number", Integer, nullable=False),
    Column("subject", String(96), nullable=False),
    Column("work", Text, nullable=False),
    Column("evidence", Text, nullable=False),
    Column("saved_at", String(32), nullable=False, default=now),
    UniqueConstraint("plan_id", "number", "subject"))

feedback = Table("ev_feedback", schema, pk(), link("version_id", "ev_version"),
    Column("dimension", Integer, nullable=False),
    Column("advice", Text, nullable=False),
    Column("at", String(32), nullable=False, default=now),
    UniqueConstraint("version_id", "dimension"))

defenses = Table("ev_defense", schema, pk(), link("version_id", "ev_version"),
    Column("starts", String(32), nullable=False),
    Column("ends", String(32), nullable=False),
    Column("room", String(96), nullable=False),
    Column("judge", String(96), nullable=False),
    UniqueConstraint("version_id"))

records = Table("ev_defense_record", schema, pk(), link("defense_id", "ev_defense"),
    Column("mark", Integer, nullable=False),
    Column("question", Text, nullable=False),
    Column("answer", Text, nullable=False),
    Column("at", String(32), nullable=False, default=now),
    UniqueConstraint("defense_id"))
