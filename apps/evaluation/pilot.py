"""Before a pilot, compare assigned evaluation teams with the read-only platform snapshot."""
from collections import defaultdict
from contextlib import closing
import os
from pathlib import Path
import sqlite3

from sqlalchemy import select

from packages.evaluation.repository import RuleError, independent_reviewers
from packages.evaluation.schema_v2 import grants, projects
from .roster import SOURCE_TASK_CODE_LIMIT, SOURCE_TASK_LABEL_LIMIT, student_map


def snapshot_projects(codes):
    uri = Path(os.environ["EV_PLATFORM_SQLITE"]).resolve().as_uri() + "?mode=ro"
    result = {}
    with closing(sqlite3.connect(uri, uri=True, timeout=1)) as db:
        db.execute("BEGIN")
        for code in sorted(codes):
            project = db.execute("SELECT id FROM project WHERE code=?", (code,)).fetchone()
            if project is None:
                continue
            tasks = db.execute("SELECT code,name FROM project_task WHERE project_id=?", project)
            task_count = sum(0 < len(key) <= SOURCE_TASK_CODE_LIMIT and key == key.strip()
                             and len(key)+len(title)+3 <= SOURCE_TASK_LABEL_LIMIT
                             for key, title in tasks)
            students = db.execute("""
                SELECT s.sid FROM project_member m
                JOIN student s ON s.id=m.student_id WHERE m.project_id=?
            """, project).fetchall()
            result[code] = (task_count, {sid for sid, in students})
    return result


def project_report(repo, project, snapshot, mapping):
    roles = defaultdict(set)
    for role, subject in repo.db.execute(select(grants.c.role, grants.c.subject).where(
            grants.c.project_id == project["id"])):
        roles[role].add(subject)

    members = repo.members(project) if isinstance(project["members"], list) else []
    students = {m["subject"] for m in members if isinstance(m, dict)
                and isinstance(m.get("subject"), str) and m["subject"].strip()}
    representative = project["representative"]
    reviewers = list(repo.db.scalars(independent_reviewers(project["id"]).where(
        grants.c.subject != representative)))
    issues = []
    if not roles["mentor"]:
        issues.append("no_mentor")
    if not students or len(students) != len(members):
        issues.append("invalid_team")
    if students != roles["student"]:
        issues.append("student_grants_mismatch")
    if representative not in (students & roles["student"]):
        issues.append("invalid_representative")
    if len(reviewers) < 2:
        issues.append("not_enough_reviewers")
    elif len(reviewers) == 2:
        issues.append("no_third_reviewer")

    source = project["source_code"]
    task_count = unmapped = outside = None
    if not source:
        issues.append("no_source")
    else:
        if mapping is not None:
            unmapped = len(students - mapping.keys())
            if unmapped:
                issues.append("unmapped_students")
        if snapshot is not None:
            if source not in snapshot:
                issues.append("source_missing")
            else:
                task_count, platform_students = snapshot[source]
                if not task_count:
                    issues.append("no_source_tasks")
                if mapping is not None:
                    outside = sum(mapping[subject] not in platform_students
                                  for subject in students if subject in mapping)
                    if outside:
                        issues.append("students_outside_source")

    return dict(code=project["code"], source=source, students=len(students),
                mentors=len(roles["mentor"]), reviewers=len(reviewers), tasks=task_count,
                unmapped=unmapped, outside=outside, issues=issues)


def preflight(repo):
    authorized = repo.rows(select(projects).where(
        projects.c.id.in_(repo.scope("admin"))).order_by(projects.c.code))
    if not authorized:
        raise RuleError("尚未获得项目管理员授权。", 403)
    codes = {p["source_code"] for p in authorized if p["source_code"]}
    snapshot = mapping = None
    if codes:
        try:
            snapshot = snapshot_projects(codes)
        except (KeyError, OSError, ValueError, sqlite3.Error):
            pass
        try:
            mapping = student_map(os.environ["EV_STUDENT_MAP_FILE"])
        except (KeyError, OSError, ValueError):
            pass
    return dict(snapshot_available=snapshot is not None if codes else None,
                mapping_available=mapping is not None if codes else None,
                projects=[project_report(repo, p, snapshot, mapping) for p in authorized])
