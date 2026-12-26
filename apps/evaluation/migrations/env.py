"""复用应用提供的连接，迁移仅作用于独立评价库。"""
from alembic import context

from packages.evaluation.schema_v4 import schema

context.configure(connection=context.config.attributes["connection"], target_metadata=schema)
with context.begin_transaction():
    context.run_migrations()
