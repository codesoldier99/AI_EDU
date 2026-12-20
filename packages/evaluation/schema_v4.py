"""个人反馈随确认成绩保存。旧记录没有反馈。"""
from sqlalchemy import Column, JSON, MetaData
from .schema_v3 import schema as previous

schema = MetaData()
for table in previous.sorted_tables:
    table.to_metadata(schema)
results = schema.tables["ev_result"]
results.append_column(Column("personal_feedback", JSON(none_as_null=True)))
outbox = schema.tables["ev_signal_outbox"]
