"""Work-by-Exception 日摘要：自动催促 vs 教师升级事项分离。"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from packages.core.config import ROOT
from packages.core.timeutil import now_str

from .analytics import classify_students, detect_contamination, pretest_posttest_baseline
from .git_telemetry import RepoAudit, audit_repos_from_csv
from .workload import log_audit_run


def _nudge_for(row: dict) -> str | None:
    """例行催促文案（可群发/站内信）；不进教师升级列表。"""
    q = row.get("quadrant")
    name = row.get("name") or row.get("sid")
    if q == "red":
        return (f"{name}：前测偏低且尚未提交练习。请先完成考试页前测对应的薄弱点破冰微题，"
                f"再进入出题测练。不必一次刷完。")
    if q == "yellow":
        return (f"{name}：前测已经不错，但系统里还没有练习记录。"
                f"请打开学习工作台，按「此刻该练什么」完成至少一份练习。")
    return None


def _escalate_for(row: dict) -> dict | None:
    """仅顽固红旗进教师行动项。"""
    q = row.get("quadrant")
    if q == "red" and (row.get("n_submitted_papers") or 0) == 0:
        # 红灯且零提交：若 ask/solve 也为 0，算顽固
        if (row.get("ask_count") or 0) + (row.get("solve_count") or 0) == 0:
            return {
                "sid": row["sid"], "name": row["name"], "klass": row["klass"],
                "kind": "stubborn_red",
                "action": "一对一关心：确认是否能登录、是否误解对照/实验安排、是否设备问题",
                "pre_score_pct": row.get("pre_score_pct"),
            }
    return None


def build_digest(course_code: str | None = None,
                 repos_csv: str | Path | None = None,
                 git_results: list[RepoAudit] | None = None) -> dict:
    students = classify_students(course_code)
    baseline = pretest_posttest_baseline(course_code)
    contamination = detect_contamination(course_code)

    nudges = []
    escalations = []
    for row in students:
        if row.get("is_control"):
            continue  # 对照班不催工作台
        n = _nudge_for(row)
        if n:
            nudges.append({"sid": row["sid"], "name": row["name"],
                           "klass": row["klass"], "quadrant": row["quadrant"],
                           "message": n})
        e = _escalate_for(row)
        if e:
            escalations.append(e)

    for c in contamination:
        escalations.append({
            "sid": c["sid"], "name": c["name"], "klass": c["klass"],
            "kind": "control_contamination",
            "action": "核查对照班是否误用工作台令牌；必要时作废污染事件并记录",
            "detail": c,
        })

    git_audits = []
    if git_results is not None:
        git_audits = [g.to_dict() if isinstance(g, RepoAudit) else g for g in git_results]
    elif repos_csv:
        git_audits = [g.to_dict() for g in audit_repos_from_csv(
            repos_csv, course_code=course_code)]

    for g in git_audits:
        for f in g.get("findings") or []:
            if f.get("severity") == "escalate":
                escalations.append({
                    "sid": g.get("sid"), "name": "", "klass": "",
                    "kind": f"git_{f.get('kind')}",
                    "action": f"人工复核仓库 {g.get('repo_path')}：{f.get('message')}",
                    "detail": f.get("detail") or {},
                })

    by_q = {"red": 0, "yellow": 0, "green": 0, "blue": 0}
    for row in students:
        if row.get("quadrant") in by_q:
            by_q[row["quadrant"]] += 1

    digest = {
        "generated_at": now_str(),
        "course": course_code or "PY-WEEK-2026W52",
        "baseline": baseline,
        "quadrant_counts": by_q,
        "students": students,
        "nudges": nudges,
        "escalations": escalations,
        "contamination": contamination,
        "git_audits": git_audits,
        "metrics": {
            "n_students": len(students),
            "n_nudges": len(nudges),
            "n_escalations": len(escalations),
            "n_contamination": len(contamination),
            "n_git_repos": len(git_audits),
            "auto_handled_ratio": round(
                len(nudges) / max(len(nudges) + len(escalations), 1), 3),
        },
    }
    # 记一笔教师工作量削减观测
    log_audit_run(
        course_code=digest["course"],
        n_nudges=len(nudges),
        n_escalations=len(escalations),
        n_repos=len(git_audits),
        payload={"quadrant_counts": by_q},
    )
    return digest


def render_markdown(digest: dict) -> str:
    m = digest["metrics"]
    lines = [
        f"# 专周例外摘要 · {digest['course']}",
        f"",
        f"生成时刻：{digest['generated_at']}",
        f"",
        f"## 总览",
        f"",
        f"- 学生 {m['n_students']} 人；自动催促 {m['n_nudges']} 条；"
        f"教师升级 {m['n_escalations']} 条；自动处理占比 {m['auto_handled_ratio']:.0%}",
        f"- 四象限：红 {digest['quadrant_counts']['red']} / "
        f"黄 {digest['quadrant_counts']['yellow']} / "
        f"绿 {digest['quadrant_counts']['green']} / "
        f"蓝 {digest['quadrant_counts']['blue']}",
        f"",
        f"## 教师行动项（仅顽固红旗）",
        f"",
    ]
    if not digest["escalations"]:
        lines.append("（无）")
    else:
        for e in digest["escalations"]:
            lines.append(f"- **{e.get('sid') or '?'}** {e.get('name','')}："
                         f"{e.get('action')}（{e.get('kind')}）")
    lines += ["", "## 可自动下发的催促", ""]
    if not digest["nudges"]:
        lines.append("（无）")
    else:
        for n in digest["nudges"]:
            lines.append(f"- [{n['quadrant']}] {n['sid']} {n['name']}：{n['message']}")
    if digest.get("contamination"):
        lines += ["", "## 对照班污染告警", ""]
        for c in digest["contamination"]:
            lines.append(f"- {c['sid']} {c['name']}：练习卷 {c['n_submitted_papers']} / "
                         f"追问 {c['ask_count']} / 解题 {c['solve_count']}")
    lines.append("")
    return "\n".join(lines)


def write_digest(digest: dict, out_dir: str | Path | None = None) -> dict:
    out = Path(out_dir) if out_dir else (
        ROOT / "var" / "practicum" / digest["course"] / "audit")
    out.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    jp = out / f"digest_{stamp}.json"
    mp = out / f"digest_{stamp}.md"
    jp.write_text(json.dumps(digest, ensure_ascii=False, indent=2), encoding="utf-8")
    mp.write_text(render_markdown(digest), encoding="utf-8")
    # 最新指针
    (out / "digest_latest.json").write_text(jp.read_text(encoding="utf-8"), encoding="utf-8")
    (out / "digest_latest.md").write_text(mp.read_text(encoding="utf-8"), encoding="utf-8")
    return {"json": str(jp), "md": str(mp), "metrics": digest["metrics"]}
