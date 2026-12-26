"""增加确认结果和送审副本，不改动既有交付与评审记录。"""
from alembic import op
from packages.evaluation.schema_v3 import copies, outbox, results, study_map

revision = "0003_outcomes"
down_revision = "0002_team_defense"


def upgrade():
    for table in (results, outbox, study_map, copies):
        table.create(op.get_bind(), checkfirst=True)


def downgrade():
    raise RuntimeError("需保留已确认结果和投递记录，请先制定归档方案。")
