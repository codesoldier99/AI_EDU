"""保留 0001 的项目、量规、版本、评分与审计。"""
from alembic import op
from sqlalchemy import Column, Integer, String, inspect
from packages.evaluation.schema_v2 import contributions, defenses, feedback, records

revision = "0002_team_defense"
down_revision = "0001_foundation"


def upgrade():
    db = op.get_bind()
    for table, column in [
        ("ev_project", Column("source_code", String(64))),
        ("ev_project", Column("team_revision", Integer, nullable=False, server_default="1")),
        ("ev_plan", Column("source_task", String(256))),
    ]:
        if column.name not in {c["name"] for c in inspect(db).get_columns(table)}:
            op.add_column(table, column)
    for table in (contributions, feedback, defenses, records):
        table.create(db, checkfirst=True)


def downgrade():
    raise RuntimeError("降级前需单独保留贡献、反馈和答辩记录。")
