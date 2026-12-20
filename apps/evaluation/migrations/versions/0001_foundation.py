"""项目评价首版表结构。"""
from alembic import op
from packages.evaluation.schema_v1 import schema

revision = "0001_foundation"
down_revision = None


def upgrade():
    schema.create_all(op.get_bind(), checkfirst=True)


def downgrade():
    raise RuntimeError("评价记录需留存，回退前请先制定数据迁移方案。")
