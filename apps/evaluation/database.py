from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event
from sqlalchemy.engine import make_url


def initialize(url):
    # 保持 PostgreSQL 默认峰值 15，允许连接跨请求复用，避免突发流量反复建连。
    pg = make_url(url).get_backend_name() == "postgresql"
    pool = {"pool_size": 15, "max_overflow": 0} if pg else {}
    engine = create_engine(url, pool_pre_ping=True, **pool)
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def enable_constraints(conn, _):
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("PRAGMA busy_timeout = 8000")
            conn.execute("PRAGMA synchronous = FULL")

        with engine.connect() as db:
            db.exec_driver_sql("PRAGMA journal_mode = WAL")

    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
    with engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "head")
    return engine
