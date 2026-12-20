"""AI_EDU 项目交付适配器。显式接收已映射、已确认的结果，不推断学生身份。"""
from dataclasses import dataclass
from datetime import datetime
import json
import re
from math import isclose
from pathlib import Path
import sys

from packages.adapters.base import ProjectSignal, persist_signals
from packages.core.db import Database, get_db, set_db
from packages.core.timeutil import to_str

METRIC = "rubric_weighted_5"


@dataclass
class EvaluationAdapter:
    receipts: list[dict]
    adapter_key = "evaluation"
    project_type = "evaluation"

    def collect(self, since=None):
        cutoff = datetime.fromisoformat(since) if isinstance(since, str) else since
        signals = []
        for row in self.receipts:
            at = to_str(datetime.fromisoformat(row["occurred_at"]))
            if cutoff and at < to_str(cutoff):
                continue
            signal = ProjectSignal(project_code=row["project_code"], student_sid=row["student_sid"],
                signal_class="doc_delivery", metric=METRIC, value=float(row["value"]),
                raw_ref="ev-"+row["id"], occurred_at=at)
            signal.validate()
            if not 1 <= signal.value <= 5:
                raise ValueError("个人分超出量规范围")
            signals.append(signal)
        return signals


def verified_persist(adapter):
    """在平台进程中使用其当前数据库，返回逐条对账通过的回执。"""
    db = get_db()
    signals = adapter.collect()
    accepted = []
    with db.tx():
        for signal in signals:
            sid = (signal.project_code, signal.student_sid)
            # 回执丢失后，映射变化不能让同一个来源再次记给另一名学生。
            if db.scalar("SELECT 1 FROM project_signal ps JOIN project p ON p.id=ps.project_id "
                         "JOIN student s ON s.id=ps.student_id WHERE ps.raw_ref=? AND ps.metric=? "
                         "AND (p.code<>? OR s.sid<>? OR ps.occurred_at<>? OR ps.signal_class<>?)",
                         (signal.raw_ref, signal.metric, *sid, signal.occurred_at, signal.signal_class)):
                continue
            if not db.scalar("SELECT 1 FROM project_member m JOIN project p ON p.id=m.project_id "
                             "JOIN student s ON s.id=m.student_id WHERE p.code=? AND s.sid=?", sid):
                continue
            persist_signals([signal])
            row = db.query_one("SELECT ps.value FROM project_signal ps JOIN project p ON p.id=ps.project_id "
                "JOIN student s ON s.id=ps.student_id WHERE p.code=? AND s.sid=? AND ps.metric=? "
                "AND ps.signal_class=? AND ps.raw_ref=? AND ps.occurred_at=?",
                (*sid, signal.metric, signal.signal_class, signal.raw_ref, signal.occurred_at))
            if row and isclose(row["value"], signal.value, rel_tol=0, abs_tol=1e-9):
                accepted.append(signal.raw_ref[3:])
    return accepted


def demo_receiver(directory, rows):
    """仅子进程演示。用独立 SQLite 文件和仓库原始迁移建立虚构接收端。"""
    path = directory / "platform-demo.db"
    if not directory.is_dir() or path.is_symlink():
        raise ValueError("需要隔离的演示目录")
    db = Database("sqlite:///"+path.as_posix())
    set_db(db)
    try:
        db.migrate(verbose=False)
        with db.tx():
            for row in rows:
                code, sid = row["project_code"], row["student_sid"]
                if not re.fullmatch(r"EV-(S0[123]|D[0-9]{3})", sid):
                    raise ValueError("仅可使用虚构身份")
                db.execute("INSERT OR IGNORE INTO project(code,name,ptype,adapter_key) VALUES(?,?,?,?)",
                           (code, "演示项目", "evaluation", "evaluation"))
                db.execute("INSERT OR IGNORE INTO student(sid,name) VALUES(?,?)", (sid, "虚构学生"))
                db.execute("INSERT OR IGNORE INTO project_member(project_id,student_id) "
                           "SELECT p.id,s.id FROM project p,student s WHERE p.code=? AND s.sid=?", (code,sid))
        return verified_persist(EvaluationAdapter(rows))
    finally:
        db.close()


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "--demo":
        raise SystemExit("仅接受独立演示目录")
    print(json.dumps(demo_receiver(Path(sys.argv[2]),json.load(sys.stdin))))
