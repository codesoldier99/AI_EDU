"""独立平台侧工具。默认只读预检，不在 Web 服务进程切换平台连接。"""
import argparse
from contextlib import closing
from getpass import getpass
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
from math import isclose

from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import make_url

from packages.adapters.evaluation import EvaluationAdapter, verified_persist
from packages.core.db import Database, set_db
from packages.evaluation import outcomes
from packages.evaluation.repository import RuleError, Store
from .identity import Identity
from .roster import student_map


def prepare(batch, ids, platform, actor):
    rows = []
    missing = outside = conflict = replay = 0
    with closing(sqlite3.connect(platform.as_uri()+"?mode=ro", uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_signal_identity'").fetchone():
            raise ValueError("missing signal migration")
        for item in batch:
            sid = ids.get(item["subject"])
            if sid is None:
                missing += 1
                continue
            if not db.execute("SELECT 1 FROM project_member m JOIN student s ON s.id=m.student_id "
                              "JOIN project p ON p.id=m.project_id WHERE s.sid=? AND p.code=?",
                              (sid, item["project_code"])).fetchone():
                outside += 1
                continue
            row = dict(id=item["id"], project_code=item["project_code"], student_sid=sid,
                       value=str(item["value"]), occurred_at=item["occurred_at"])
            signal = EvaluationAdapter([row]).collect()[0]
            previous = db.execute("SELECT p.code,s.sid,ps.signal_class,ps.occurred_at,ps.value "
                "FROM project_signal ps JOIN project p ON p.id=ps.project_id "
                "JOIN student s ON s.id=ps.student_id WHERE ps.raw_ref=? AND ps.metric=?",
                (signal.raw_ref, signal.metric)).fetchall()
            if previous:
                expected = (signal.project_code, sid, signal.signal_class, signal.occurred_at)
                if len(previous) != 1 or previous[0][:4] != expected or not isclose(
                        previous[0][4], signal.value, rel_tol=0, abs_tol=1e-9):
                    conflict += 1
                    continue
                replay += 1
            rows.append(row)
    adapter = EvaluationAdapter(rows)
    payload = [actor, str(platform), [[r["id"], r["attempts"]] for r in batch], rows, replay]
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    return adapter, dict(batch=len(batch), eligible=len(rows), unmapped=missing,
                         not_member=outside, conflict=conflict, replay=replay, fingerprint=digest)


def preview(repo, actor):
    """工作台仅可读汇总，不返回学生身份、成绩、文件路径或提交指纹。"""
    batch = outcomes.queue(repo, pending=True)
    try:
        platform = Path(os.environ["EV_PLATFORM_SQLITE"]).resolve(strict=True)
        ids = student_map(os.environ["EV_STUDENT_MAP_FILE"])
        _, report = prepare(batch, ids, platform, actor)
    except (KeyError, ValueError, OSError, sqlite3.Error) as exc:
        raise RuleError("预检暂不可用，请检查主平台只读库、迁移和学生映射文件。", 503) from exc
    report.pop("fingerprint")
    return report


def run(token, commit=None):
    actor = Identity(False).subject(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
    secret = os.getenv("EV_DATABASE_URL_FILE")
    if secret and os.getenv("EV_DATABASE_URL"):
        raise ValueError("ambiguous source")
    url = make_url(Path(secret).read_text("utf-8-sig").strip() if secret else os.environ["EV_DATABASE_URL"])
    platform = Path(os.environ["EV_PLATFORM_SQLITE"]).resolve(strict=True)
    if not platform.is_file():
        raise ValueError("invalid destination")
    if url.get_backend_name() == "sqlite":
        source = Path(url.database).resolve(strict=True)
        if platform.samefile(source):
            raise ValueError("separate databases required")
    engine = create_engine(url)
    try:
        with engine.begin() as db:
            if inspect(db).has_table("ev_demo_student"):
                raise ValueError("demo source")
            repo = Store(db,actor)
            batch = outcomes.queue(repo, pending=True)
            ids = student_map(os.environ["EV_STUDENT_MAP_FILE"])
            adapter, report = prepare(batch, ids, platform, actor)
            if commit is None:
                return dict(report, mode="preview")
            if commit != report["fingerprint"]:
                raise ValueError("stale preview")
            verified = set()
            if adapter.receipts:
                # 此处仅由独立命令行进程调用，复用主平台的事务及信号去重机制。
                with closing(Database("sqlite:///"+platform.as_posix())) as target:
                    set_db(target)
                    verified = set(verified_persist(adapter))
            outcomes.acknowledge(repo, batch, verified)
            return dict(report, mode="commit", sent=len(verified), retry=len(batch)-len(verified))
    finally:
        engine.dispose()


def main():
    parser = argparse.ArgumentParser(description="预检或回传管理员获授权项目的确认成绩")
    parser.add_argument("--commit", metavar="FINGERPRINT", help="核对预检批次后写入")
    options = parser.parse_args()
    try:
        token = getpass("管理员 JWT: ") if sys.stdin.isatty() else sys.stdin.readline().strip()
        report = run(token, options.commit)
    except RuleError as exc:
        raise SystemExit(f"授权或业务校验失败（{exc.status}）") from None
    except Exception:
        raise SystemExit("回传未完成。请检查配置、数据库与映射，重新预检并核对回执。") from None
    print(json.dumps(report))
    return 2 if report.get("retry") else 0


if __name__ == "__main__":
    sys.exit(main())
