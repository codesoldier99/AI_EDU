"""保留已有成绩和导师内部依据。"""
from alembic import op
import sqlalchemy as sa

revision = "0004_personal_feedback"
down_revision = "0003_outcomes"


def upgrade():
    op.add_column("ev_result", sa.Column("personal_feedback", sa.JSON(), nullable=True))


def downgrade():
    raise RuntimeError("请先归档已发布给学生的反馈。")
