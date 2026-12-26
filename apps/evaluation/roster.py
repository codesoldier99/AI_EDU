"""仅在已授权的工作台响应中附加学生资料，不写入版本快照。"""
import json
import logging
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from packages.evaluation.demo import DEMO_SIDS, IDENTITIES
from packages.evaluation.repository import RuleError


SOURCE_TASK_CODE_LIMIT = 80
SOURCE_TASK_LABEL_LIMIT = 256


def task_catalog(codes):
    """只查询导师被授权的来源项目；发布时再次读取，避免写入已撤销的关联。"""
    codes = sorted({code for code in codes if code})
    if not codes:
        return []
    try:
        uri = Path(os.environ["EV_PLATFORM_SQLITE"]).resolve().as_uri()+"?mode=ro"
        catalog = []
        with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
            for code in codes:
                project = db.execute("SELECT id,name FROM project WHERE code=?", (code,)).fetchone()
                if not project:
                    continue
                tasks = db.execute("""
                    SELECT t.code,t.name,parent.code,t.milestone FROM project_task t
                    LEFT JOIN project_task parent ON parent.id=t.parent_id AND parent.project_id=t.project_id
                    WHERE t.project_id=? ORDER BY t.seq,t.id
                """, (project[0],))
                catalog.append(dict(code=code,title=project[1],tasks=[
                    dict(code=k,name=name,parent=parent or "",milestone=bool(flag))
                    for k,name,parent,flag in tasks]))
        return catalog
    except (KeyError,OSError,sqlite3.Error) as exc:
        raise RuleError("无法读取主平台任务树，请检查只读库配置。",503) from exc


def student_map(path):
    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise ValueError("duplicate account")
        return dict(pairs)
    ids = json.loads(Path(path).read_text("utf-8-sig"), object_pairs_hook=unique)
    if (not isinstance(ids, dict) or not all(isinstance(v, str) and v and v.strip() == v
            and v.isprintable() for v in (*ids.keys(), *ids.values()))
            or len(set(ids.values())) != len(ids)):
        raise ValueError("invalid identity map")
    return ids


def _profiles(keys):
    source = os.getenv("EV_PLATFORM_SQLITE")
    mapping = os.getenv("EV_STUDENT_MAP_FILE")
    if not source or not mapping:
        return {}
    try:
        ids = student_map(mapping)
        uri = Path(source).resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
            db.row_factory = sqlite3.Row
            result = {}
            for code, subject in keys:
                if subject not in ids:
                    continue
                row = db.execute("""
                    SELECT s.sid, s.name, s.cohort, s.klass
                    FROM project p JOIN project_member m ON m.project_id=p.id
                    JOIN student s ON s.id=m.student_id
                    WHERE p.code=? AND s.sid=?
                """, (code, ids[subject])).fetchone()
                if row:
                    result[code, subject] = dict(row)
            return result
    except (OSError, ValueError, sqlite3.Error):
        logging.getLogger(__name__).warning("无法读取平台学生资料，请检查只读数据库及身份映射。")
        return {}


def enrich(projects, role, actor, demo_mode, imported=None):
    if role not in ("mentor", "student"):
        return
    visible = []
    for project in projects:
        code = project.get("source_code") or project["code"]
        for member in project["members"]:
            subject = member["subject"]
            if role == "mentor" or subject == actor:
                visible.append(((code, subject), member))
    if not visible:
        return
    profiles = {} if demo_mode else _profiles({key for key, _ in visible})
    for key, member in visible:
        subject = key[1]
        if demo_mode and imported and subject in imported:
            member["profile"] = imported[subject]
        elif demo_mode and subject in DEMO_SIDS:
            member["profile"] = dict(sid=DEMO_SIDS[subject], name=IDENTITIES[subject][0],
                                     cohort="2023级", klass="软件工程演示班")
        else:
            member["profile"] = profiles.get(key)
