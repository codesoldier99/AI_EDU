"""专周平台管理路由：工作台闸门状态、破冰微题、审计摘要、IEEE 导出、PR 关卡。

本文件只做路由与鉴权，业务在 packages/{coursepack,practicum,agents}。
考试相关接口不在此文件——对照班硬隔离不得影响 /api/exam/*。
"""
from __future__ import annotations

from pathlib import Path

from packages.agents import pr_gate
from packages.coursepack import access as wb_access
from packages.coursepack.loader import load_course, validate_course
from packages.practicum import icebreaker
from packages.practicum.audit import analytics, exception_digest, ieee_export, workload
from packages.practicum.audit import git_telemetry

from .. import auth
from ..microapi import App, FileResponse, HTTPError, Request


def _student_id(req: Request, raw=None) -> int:
    if raw is None:
        raw = req.principal.get("student_id") or req.qi("student_id")
    if raw is None:
        raise HTTPError(400, "缺少 student_id")
    sid = int(raw)
    auth.assert_can_view_student(req, sid)
    return sid


def _block_control(req: Request, student_id: int) -> None:
    """对照班硬拦截；教师代查放行。"""
    err = wb_access.workbench_gate(req.principal, student_id)
    if err:
        raise HTTPError(403, err["error"])


def register(app: App) -> None:
    # -------- 工作台访问状态（学生端轮询；对照班拿到礼貌说明） --------
    @app.get("/api/workbench/access")
    def workbench_access(req: Request):
        sid = _student_id(req)
        enabled = wb_access.is_workbench_enabled(student_id=sid)
        out = {
            "student_id": sid,
            "workbench_enabled": enabled,
            "klass": wb_access.student_klass(sid),
            "exam_url": "/exam.html",
            "confidence": 1.0,
            "evidence_count": 1,
        }
        if not enabled:
            out["notice"] = wb_access.CONTROL_NOTICE
            out["code"] = "control_group_isolated"
        return out

    # -------- 破冰微题 --------
    @app.get("/api/icebreaker")
    def icebreaker_status(req: Request):
        sid = _student_id(req)
        _block_control(req, sid)
        course = req.q("course") or "PY-WEEK-2026W52"
        return icebreaker.evaluate(sid, course).to_dict()

    @app.post("/api/icebreaker/start")
    def icebreaker_start(req: Request):
        b = req.json
        sid = _student_id(req, b.get("student_id"))
        _block_control(req, sid)
        course = b.get("course") or req.q("course") or "PY-WEEK-2026W52"
        return icebreaker.start_micro_paper(sid, course)

    # -------- 课程包校验（教师） --------
    @app.get("/api/coursepack/validate", role="teacher")
    def coursepack_validate(req: Request):
        code = req.q("course") or "PY-WEEK-2026W52"
        try:
            pkg = load_course(code)
            warnings = validate_course(pkg)
        except (FileNotFoundError, ValueError) as exc:
            raise HTTPError(400, str(exc)) from exc
        return {
            "ok": True, "code": pkg.code, "name": pkg.name,
            "cohorts": [
                {"id": c.id, "klass": c.klass,
                 "workbench_enabled": c.workbench_enabled} for c in pkg.cohorts
            ],
            "n_kps": len(pkg.kps), "n_tasks": len(pkg.tasks),
            "warnings": warnings,
            "git_audit": {
                "allow_public_repo": pkg.git_audit.allow_public_repo,
                "max_group_size": pkg.git_audit.max_group_size,
            },
        }

    # -------- 审计 / 四象限 / 例外摘要 --------
    @app.get("/api/teacher/audit/quadrants", role="teacher")
    def audit_quadrants(req: Request):
        course = req.q("course") or "PY-WEEK-2026W52"
        klass = req.q("klass")
        auth.assert_can_view_class(req, klass)
        rows = analytics.classify_students(course, klass)
        # 教师 ACL：若有班级白名单，过滤
        klasses = req.principal.get("klasses") or []
        if klasses:
            rows = [r for r in rows if r.get("klass") in klasses]
        return {"items": rows, "course": course,
                "note": "四象限只用于发现例外，不用于排名或考核"}

    @app.get("/api/teacher/audit/baseline", role="teacher")
    def audit_baseline(req: Request):
        return analytics.pretest_posttest_baseline(req.q("course") or "PY-WEEK-2026W52")

    @app.get("/api/teacher/audit/kp-accuracy", role="teacher")
    def audit_kp_acc(req: Request):
        return {"items": analytics.kp_accuracy(
            req.q("course") or "PY-WEEK-2026W52", req.q("exam"))}

    @app.get("/api/teacher/audit/contamination", role="teacher")
    def audit_contam(req: Request):
        return {"items": analytics.detect_contamination(
            req.q("course") or "PY-WEEK-2026W52")}

    @app.post("/api/teacher/audit/digest", role="teacher")
    def audit_digest(req: Request):
        b = req.json
        course = b.get("course") or "PY-WEEK-2026W52"
        repos = b.get("repos_csv")
        digest = exception_digest.build_digest(course, repos_csv=repos)
        written = exception_digest.write_digest(digest, b.get("out_dir"))
        return {"digest": {
            "metrics": digest["metrics"],
            "quadrant_counts": digest["quadrant_counts"],
            "n_nudges": len(digest["nudges"]),
            "n_escalations": len(digest["escalations"]),
            "nudges": digest["nudges"][:100],
            "escalations": digest["escalations"][:100],
            "contamination": digest["contamination"],
        }, "files": written}

    @app.get("/api/teacher/audit/workload", role="teacher")
    def audit_workload(req: Request):
        return workload.workload_stats(
            req.q("course"), req.qi("days", 30) or 30)

    @app.post("/api/teacher/audit/git", role="teacher")
    def audit_git(req: Request):
        b = req.json
        if not b.get("repos_csv"):
            raise HTTPError(400, "缺少 repos_csv")
        results = git_telemetry.audit_repos_from_csv(
            b["repos_csv"], course_code=b.get("course"),
            run_pytest=bool(b.get("run_pytest")))
        return {"items": [r.to_dict() for r in results]}

    # -------- IEEE Access 导出 --------
    @app.get("/api/teacher/ieee-export", role="teacher")
    def ieee_export_api(req: Request):
        course = req.q("course") or "PY-WEEK-2026W52"
        fmt = (req.q("format") or "json").lower()
        data = ieee_export.export_research_tables(course)
        if fmt == "download":
            written = ieee_export.write_research_export(course, req.q("out_dir"))
            # 返回 manifest 供下载指引；大文件走目录
            return written
        return data

    @app.get("/api/teacher/ieee-export/ancova.csv", role="teacher")
    def ieee_ancova_csv(req: Request):
        course = req.q("course") or "PY-WEEK-2026W52"
        written = ieee_export.write_research_export(course)
        path = Path(written["files"]["ancova"]["path"])
        return FileResponse(path, content_type="text/csv; charset=utf-8",
                            filename="ancova.csv")

    # -------- PR 苏格拉底关卡 --------
    @app.post("/api/pr-gate/open")
    def pr_gate_open(req: Request):
        b = req.json
        # 学生开自己的关；教师可代开
        sid_str = b.get("student_sid") or req.principal.get("sid") or ""
        if req.principal.get("role") == "student":
            if sid_str and sid_str != req.principal.get("sid"):
                raise HTTPError(403, "学生只能为自己开关卡")
            sid_str = req.principal.get("sid") or sid_str
        if not sid_str:
            raise HTTPError(400, "缺少 student_sid")
        if not (b.get("diff_excerpt") or "").strip():
            raise HTTPError(400, "缺少 diff_excerpt")
        # 对照班不走工作台，但 PR 关卡属于项目过程——允许（迁移任务侧）
        g = pr_gate.open_gate(
            student_sid=sid_str,
            pr_ref=str(b.get("pr_ref") or ""),
            diff_excerpt=b["diff_excerpt"],
            course_code=str(b.get("course_code") or ""),
            language=str(b.get("language") or "python"),
        )
        return g.to_dict()

    @app.post("/api/pr-gate/{gate_id}/answer")
    def pr_gate_answer(req: Request):
        gid = int(req.path_params["gate_id"])
        g = pr_gate.get_gate(gid)
        if req.principal.get("role") == "student":
            if g.student_sid != req.principal.get("sid"):
                raise HTTPError(403, "只能回答自己的关卡")
        b = req.json
        try:
            out = pr_gate.answer_gate(gid, b.get("answer") or b.get("text") or "")
        except ValueError as exc:
            raise HTTPError(400, str(exc)) from exc
        return out.to_dict()

    @app.get("/api/pr-gate/{gate_id}")
    def pr_gate_view(req: Request):
        g = pr_gate.get_gate(int(req.path_params["gate_id"]))
        if req.principal.get("role") == "student" and g.student_sid != req.principal.get("sid"):
            raise HTTPError(403, "只能查看自己的关卡")
        return g.to_dict()

    @app.get("/api/teacher/pr-gate", role="teacher")
    def pr_gate_list(req: Request):
        items = pr_gate.list_gates(
            student_sid=req.q("sid"), status=req.q("status"),
            course_code=req.q("course"), limit=req.qi("limit", 50) or 50)
        return {"items": [g.to_dict() for g in items]}
