"""演示回传固定到独立 SQLite 平台副本，真实平台凭证和地址不进入演示进程。"""
import json
import logging
from pathlib import Path
import subprocess
import sys
from threading import Lock

from packages.evaluation import demo, outcomes
from packages.evaluation.repository import Store

_guard = Lock()


def deliver(engine, actor, directory):
    with _guard:
        with engine.connect() as db:
            ids = {**demo.DEMO_SIDS, **{sid: sid for sid in demo.directory(db)}}
            batch = outcomes.queue(Store(db,actor), pending=True)
        if not batch:
            return {"sent": 0, "retry": 0}
        rows = [dict(id=r["id"], project_code=r["project_code"], student_sid=ids[r["subject"]],
                     value=str(r["value"]), occurred_at=r["occurred_at"])
                for r in batch if r["subject"] in ids]
        verified = set()
        if rows:
            try:
                process = subprocess.run([sys.executable,"-m","packages.adapters.evaluation","--demo",str(directory)],
                    cwd=Path(__file__).resolve().parents[2], input=json.dumps(rows), text=True,
                    capture_output=True, check=True, timeout=20)
                verified = set(json.loads(process.stdout)) & {r["id"] for r in rows}
            except (OSError, subprocess.SubprocessError, ValueError):
                logging.warning("演示接收端未确认本次投递，等待重试。")
        with engine.begin() as db:
            outcomes.acknowledge(Store(db,actor), batch, verified)
        return {"sent": len(verified), "retry": len(batch)-len(verified)}
