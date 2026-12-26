"""0003 只增加成绩、出站记录、研究代号和独立送审副本。"""
from sqlalchemy import (JSON, Column, Integer, LargeBinary, MetaData, Numeric, String, Table,
                        Text, UniqueConstraint)

from .schema_v1 import link, now, pk
from .schema_v2 import schema as previous

schema = MetaData()
for table in previous.sorted_tables:
    table.to_metadata(schema)

results = Table("ev_result", schema, pk(), link("project_id","ev_project"),
    link("version_id","ev_version"), Column("subject", String(96), nullable=False),
    Column("point", String(2), nullable=False),
    Column("value", Numeric(10,8), nullable=False),
    Column("rule", Text, nullable=False), Column("actor", String(96), nullable=False),
    Column("confirmed_at", String(32), nullable=False, default=now),
    UniqueConstraint("version_id","subject"), UniqueConstraint("project_id","subject","point"))

outbox = Table("ev_signal_outbox", schema, pk(), link("result_id","ev_result"),
    Column("project_code", String(64), nullable=False),
    Column("occurred_at", String(32), nullable=False),
    Column("status", String(20), nullable=False, default="pending"),
    Column("attempts", Integer, nullable=False, default=0),
    Column("last_attempt", String(32)), Column("delivered_at", String(32)),
    UniqueConstraint("result_id"))

study_map = Table("ev_study_map", schema, pk(),
    Column("study", String(64), nullable=False), Column("subject", String(96), nullable=False),
    Column("code", String(48), nullable=False),
    UniqueConstraint("study","subject"), UniqueConstraint("study","code"))

copies = Table("ev_blind_page", schema, pk(), link("version_id","ev_version"),
    Column("position", Integer, nullable=False),
    Column("page", Integer, nullable=False),
    Column("masks", JSON, nullable=False),
    Column("image", LargeBinary, nullable=False),
    Column("approved_by", String(96), nullable=False),
    Column("approved_at", String(32), nullable=False, default=now),
    UniqueConstraint("version_id","position","page"))
