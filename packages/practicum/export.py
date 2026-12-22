"""按论文口径导出数据包（与《本周数据采集与分析方案》第 4 节一致）。

输出（全部是派生物，可随时从事件流与考试表重算）：
    students.csv   pid, class
    events.csv     event_id, student_id, kp_id, item_id, ts, event_type, correct,
                   hint_level, ai_used, source
    pretest.csv    student_id, kp_id, item_id, correct
    posttest.csv   student_id, kp_id, item_id, form, correct
    oral.csv       student_id, kp_id, score_0_4, sampled, grader_id
    manifest.json  规格参数、各文件 sha256、截止口径
另写 mapping.local.csv（学号 -> 化名）到工作目录，**不放进导出包**。

口径（事先固定，写进论文方法部分）：
- 只取规格里的知识点；只取实验班的过程事件；
- 截断：后测 T1 首位考生开考之前的事件才进入 events.csv（后测本身是真值，不能反过来当证据）；
- attempt：quiz / practice / homework 的判分事件；ask_turn 是辅导对话中的"有进展"，
  本身就在被辅导，一律记 hint_level>=1；
- hint_level：同一学生同一知识点，距上一次作答以来出现过的最高降级等级（escalation.payload.level）；
- review：复检卷（papers.review）上的作答，考试环境下无提示，hint_level=0；
- transfer：source='practicum' 的迁移任务判分；
- 考试题"未判定"导出为空值，分析时该学生-知识点对不计入真值（判不了 ≠ 判错）。
"""
from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

from packages.core.db import get_db, loads
from packages.graph import repo as graph_repo
from packages.state import repo as state_repo

from .config import WORK_DIR, PracticumSpec, RosterEntry

ATTEMPT_TYPES = {"quiz", "practice", "homework"}
ASSISTED_TYPES = {"ask_turn"}


def pseudonyms(roster: list[RosterEntry]) -> dict[str, str]:
    out: dict[str, str] = {}
    for klass, prefix in (("exp", "E"), ("ctrl", "C")):
        for i, e in enumerate(sorted((r for r in roster if r.klass == klass), key=lambda r: r.sid), 1):
            out[e.sid] = f"{prefix}{i:02d}"
    return out


def _exam_ids(spec: PracticumSpec) -> dict[str, int]:
    db = get_db()
    out = {}
    for role, code in spec.papers.items():
        row = db.query_one("SELECT id FROM exam WHERE code=?", (code,))
        if row:
            out[role] = row["id"]
    return out


def posttest_cutoff(spec: PracticumSpec) -> str | None:
    eid = _exam_ids(spec).get("post_t1")
    if not eid:
        return None
    return get_db().scalar("SELECT MIN(started_at) FROM exam_session WHERE exam_id=?", (eid,))


def _exam_rows(exam_id: int, sid_by_id: dict[int, str]) -> list[dict]:
    rows = get_db().query(
        "SELECT s.student_id, a.question_id, a.is_correct, q.kp_id, a.answered_at, s.started_at"
        " FROM exam_answer a JOIN exam_session s ON s.id=a.session_id"
        " JOIN question q ON q.id=a.question_id"
        " WHERE s.exam_id=? AND s.status!='voided'", (exam_id,))
    return [r for r in rows if r["student_id"] in sid_by_id]


def build(spec: PracticumSpec, roster: list[RosterEntry]) -> dict[str, list[dict]]:
    db = get_db()
    pid = pseudonyms(roster)
    kp_code: dict[int, str] = {}
    for code in spec.kps:
        kp = graph_repo.get_kp_by_code(code)
        if kp:
            kp_code[kp.id] = code
    sid_by_id: dict[int, str] = {}
    for e in roster:
        st = state_repo.get_student_by_sid(e.sid)
        if st:
            sid_by_id[st["id"]] = e.sid
    klass = {e.sid: e.klass for e in roster}
    exam_ids = _exam_ids(spec)
    review_id = exam_ids.get("review")
    cutoff = posttest_cutoff(spec)

    events: list[dict] = []
    for st_id, sid in sorted(sid_by_id.items(), key=lambda x: x[1]):
        if klass[sid] != "exp":
            continue
        pending_hint: dict[int, int] = {}       # kp_id -> 自上次作答以来的最高降级等级
        for ev in state_repo.list_events(student_id=st_id, order="id"):
            kp_id = ev["kp_id"]
            if kp_id not in kp_code:
                continue
            if cutoff and ev["occurred_at"] >= cutoff:
                continue
            pl = ev["payload"] if isinstance(ev["payload"], dict) else (loads(ev["payload"], {}) or {})
            base = {"event_id": ev["id"], "student_id": pid[sid], "kp_id": kp_code[kp_id],
                    "item_id": ev["source_ref"], "ts": ev["occurred_at"], "correct": "",
                    "hint_level": 0, "ai_used": "", "source": ev["source"]}
            et = ev["event_type"]
            if et == "escalation":
                lvl = int(pl.get("level", 1) or 1)
                pending_hint[kp_id] = max(pending_hint.get(kp_id, 0), lvl)
                events.append({**base, "event_type": "hint", "hint_level": lvl})
            elif et in ATTEMPT_TYPES | ASSISTED_TYPES and ev["is_correct"] is not None:
                h = pending_hint.pop(kp_id, 0)
                if et in ASSISTED_TYPES:
                    h = max(h, 1)
                events.append({**base, "event_type": "attempt", "correct": int(ev["is_correct"]),
                               "hint_level": h})
            elif et == "exam" and review_id and ev["source_ref"].startswith(f"exam:{review_id}#") \
                    and ev["is_correct"] is not None:
                events.append({**base, "event_type": "review", "correct": int(ev["is_correct"])})
            elif et == "lab" and ev["source"] == "practicum" and ev["is_correct"] is not None:
                ai = pl.get("ai_used")
                events.append({**base, "event_type": "transfer", "correct": int(ev["is_correct"]),
                               "ai_used": "" if ai is None else int(ai)})

    def exam_table(role: str, form: str | None = None) -> list[dict]:
        eid = exam_ids.get(role)
        if not eid:
            return []
        out = []
        for r in _exam_rows(eid, sid_by_id):
            if r["kp_id"] not in kp_code:
                continue
            row = {"student_id": pid[sid_by_id[r["student_id"]]], "kp_id": kp_code[r["kp_id"]],
                   "item_id": f"q{r['question_id']}",
                   "correct": "" if r["is_correct"] is None else int(r["is_correct"])}
            if form:
                row["form"] = form
            out.append(row)
        return out

    oral = []
    for ev in db.query("SELECT * FROM learning_event WHERE event_type='oral_audit' AND source='practicum'"
                       " AND source_ref LIKE ? ORDER BY id", (f"practicum:{spec.code}#%",)):
        sid = sid_by_id.get(ev["student_id"])
        if not sid or ev["kp_id"] not in kp_code:
            continue
        pl = loads(ev["payload"], {}) or {}
        oral.append({"student_id": pid[sid], "kp_id": kp_code[ev["kp_id"]],
                     "score_0_4": pl.get("score", ""), "sampled": int(bool(pl.get("sampled"))),
                     "grader_id": pl.get("rater", "")})

    return {
        "students": [{"student_id": pid[e.sid], "class": e.klass} for e in
                     sorted(roster, key=lambda r: pid[r.sid])],
        "events": events,
        "pretest": exam_table("pre"),
        "posttest": exam_table("post_t1", "T1") + exam_table("post_t2", "T2"),
        "oral": oral,
        "_meta": [{"cutoff": cutoff or ""}],
    }


COLUMNS = {
    "students": ["student_id", "class"],
    "events": ["event_id", "student_id", "kp_id", "item_id", "ts", "event_type", "correct",
               "hint_level", "ai_used", "source"],
    "pretest": ["student_id", "kp_id", "item_id", "correct"],
    "posttest": ["student_id", "kp_id", "item_id", "form", "correct"],
    "oral": ["student_id", "kp_id", "score_0_4", "sampled", "grader_id"],
}


def write(spec: PracticumSpec, roster: list[RosterEntry], out_dir: str | Path) -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    data = build(spec, roster)
    manifest = {"practicum": spec.code, "kps": spec.kps, "papers": spec.papers,
                "retention_gap_days": spec.retention_gap_days,
                "response_theta": spec.response_theta,
                "conventional_theta": spec.conventional_theta,
                "posttest_cutoff_utc": data["_meta"][0]["cutoff"], "files": {}}
    for name, cols in COLUMNS.items():
        p = out / f"{name}.csv"
        with open(p, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            for row in data[name]:
                w.writerow({c: row.get(c, "") for c in cols})
        manifest["files"][p.name] = {"rows": len(data[name]),
                                     "sha256": hashlib.sha256(p.read_bytes()).hexdigest()}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2),
                                       encoding="utf-8")
    # 学号与化名的对照只留在服务器工作目录
    mp = WORK_DIR / spec.code / "mapping.local.csv"
    mp.parent.mkdir(parents=True, exist_ok=True)
    with open(mp, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["sid", "pid", "class"])
        for sid, p in sorted(pseudonyms(roster).items(), key=lambda x: x[1]):
            w.writerow([sid, p, next(r.klass for r in roster if r.sid == sid)])
    return manifest
