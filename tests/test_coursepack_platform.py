"""专周平台四项升级：course.yaml / 对照隔离 / 破冰 / 审计 / PR 关卡。"""
from __future__ import annotations

import csv
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from base import ROOT, DBTestCase, OfflineLLMMixin

from packages.core.db import get_db
from packages.state import repo as state_repo


def _git(repo: Path, *args: str, date: str | None = None,
         author: str = "Stu <s@x>", committer: str | None = None) -> str:
    env = {
        "PATH": "/usr/bin:/bin",
        "GIT_AUTHOR_NAME": author.split("<")[0].strip(),
        "GIT_AUTHOR_EMAIL": author.split("<")[1].rstrip(">").strip() if "<" in author else "s@x",
        "GIT_COMMITTER_NAME": (committer or author).split("<")[0].strip(),
        "GIT_COMMITTER_EMAIL": (
            (committer or author).split("<")[1].rstrip(">").strip()
            if "<" in (committer or author) else "s@x"),
    }
    if date:
        env["GIT_AUTHOR_DATE"] = date
        env["GIT_COMMITTER_DATE"] = date
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, text=True,
        env=env, check=True).stdout.strip()


class CourseYamlTest(unittest.TestCase):
    def test_load_reference_py_week(self):
        from packages.coursepack import load_course, validate_course

        pkg = load_course("PY-WEEK-2026W52")
        self.assertEqual(pkg.code, "PY-WEEK-2026W52")
        self.assertEqual(len(pkg.cohorts), 2)
        exp = pkg.cohort_by_id("exp")
        ctrl = pkg.cohort_by_id("ctrl")
        self.assertTrue(exp.workbench_enabled)
        self.assertFalse(ctrl.workbench_enabled)
        self.assertTrue(pkg.git_audit.allow_public_repo)
        self.assertEqual(pkg.git_audit.max_group_size, 6)
        self.assertGreaterEqual(len(pkg.kps), 10)
        self.assertEqual(len(pkg.tasks), len(pkg.kps))
        warnings = validate_course(pkg)
        # practice_bank 在 private/ 可能缺失——只允许这类警告
        for w in warnings:
            self.assertTrue("practice_bank" in w or "knowledge" in w or "尚未" in w
                            or "private" in w or "不存在" in w, w)

    def test_ctrl_klass_disables_workbench(self):
        from packages.coursepack import load_course

        pkg = load_course("PY-WEEK-2026W52")
        self.assertFalse(pkg.workbench_enabled_for_klass("对照班"))
        self.assertTrue(pkg.workbench_enabled_for_klass("实验班"))

    def test_init_course_scaffold(self):
        from packages.coursepack.loader import COURSES_DIR, init_course_dir

        code = "TEST-COURSE-TMP"
        dest = COURSES_DIR / code
        if dest.exists():
            import shutil
            shutil.rmtree(dest)
        path = init_course_dir(code, name="临时课", language="python")
        self.assertTrue(path.exists())
        text = path.read_text(encoding="utf-8")
        self.assertIn(f"code: {code}", text)
        import shutil
        shutil.rmtree(dest)


class MigrationCompatTest(DBTestCase):
    def test_013_creates_tables_idempotent(self):
        db = get_db()
        # DBTestCase 已 migrate；再跑一遍应幂等
        db.migrate(verbose=False)
        for t in ("audit_run_log", "audit_nudge_log", "pr_socratic_gate"):
            n = db.scalar(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?", (t,))
            self.assertEqual(n, 1, t)
        # 旧表仍在
        self.assertEqual(
            db.scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='student'"), 1)
        self.assertEqual(
            db.scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='learning_event'"), 1)


class ControlIsolationTest(DBTestCase, OfflineLLMMixin):
    def setUp(self):
        super().setUp()
        self.exp = state_repo.upsert_student("E2601", "实验生", "PY-WEEK-2026W52", "实验班")
        self.ctrl = state_repo.upsert_student("C2602", "对照生", "PY-WEEK-2026W52", "对照班")
        from packages.coursepack.access import set_default_course
        set_default_course("PY-WEEK-2026W52")

    def test_workbench_flags(self):
        from packages.coursepack.access import is_workbench_enabled

        self.assertTrue(is_workbench_enabled(student_id=self.exp))
        self.assertFalse(is_workbench_enabled(student_id=self.ctrl))

    def test_api_blocks_control_practice_keeps_exam_open(self):
        from apps.api.microapi import HTTPError
        from apps.api.server import create_app

        app = create_app()

        def call(method, path, token, body=None):
            from apps.api.microapi import Request
            import json as _json
            # 走路由表手工调用
            for m, pat, handler, meta in app.routes:
                if m != method:
                    continue
                mo = pat.match(path)
                if not mo:
                    continue
                req = Request(method=method, path=path, headers={"x-auth-token": token},
                              path_params=mo.groupdict(),
                              body=_json.dumps(body or {}).encode() if body is not None else b"")
                from apps.api import auth as auth_mod
                auth_mod.middleware(req, meta)
                return handler(req)
            raise AssertionError(f"no route {method} {path}")

        # 对照班练习被拒
        with self.assertRaises(HTTPError) as cm:
            call("GET", "/api/practice-plan", "student:C2602")
        self.assertEqual(cm.exception.status, 403)
        self.assertIn("对照", cm.exception.message)

        # 工作台状态接口返回说明
        acc = call("GET", "/api/workbench/access", "student:C2602")
        self.assertFalse(acc["workbench_enabled"])
        self.assertIn("exam.html", acc["exam_url"])

        # 实验班可访问（可能因无任务返回空计划，但不 403）
        plan = call("GET", "/api/practice-plan", "student:E2601")
        self.assertIn("targets", plan)

        # 考试登录接口仍是 public——对照班不受工作台闸门影响
        # 这里只验证 exam 路由仍注册且 public 标记存在
        exam_login = next(
            (meta for m, pat, h, meta in app.routes
             if m == "POST" and pat.pattern.find("exam/login") >= 0), None)
        self.assertIsNotNone(exam_login)
        self.assertTrue(exam_login.get("public"))


class IcebreakerTest(DBTestCase, OfflineLLMMixin):
    def setUp(self):
        super().setUp()
        from packages.graph import repo as g
        from packages.quiz import bank
        from packages.exam import paper as exam_paper

        cid = g.upsert_course("PYT", "Py", 2)
        # 用课程包内真实 KP 代码，破冰才会命中已审题
        self.kp = g.upsert_kp(cid, "PY-01-03", "条件与循环", "")
        self.exp = state_repo.upsert_student("EIB1", "低分生", "PY-WEEK-2026W52", "实验班")
        # 已审练习题（origin=teacher 默认已审）
        self.qid = bank.add(
            self.kp, "1+1=?", "2", qtype="numeric", grader="numeric",
            origin="teacher", citations=[{"title": "测试"}], difficulty=0.2)

        # 造一场前测与低分提交
        eid = get_db().execute(
            "INSERT INTO exam(code, title, duration_min, status, total_score, paper,"
            " shuffle, note, created_at) VALUES(?,?,?,?,?,?,?,?,datetime('now'))",
            ("PY-WEEK-PRE", "前测", 60, "published", 100.0,
             json.dumps({"items": []}), 0, ""))
        # 直接插 session + answer
        sess = get_db().execute(
            "INSERT INTO exam_session(exam_id, student_id, token, started_at, deadline_at,"
            " submitted_at, status, item_order, score_a, score_b, total_score, n_pending)"
            " VALUES(?,?,?,datetime('now'),datetime('now','+1 hour'),datetime('now'),"
            " 'submitted','[]',30,0,30,0)",
            (eid, self.exp, "tokib1"))
        # 题目挂到题库并写答错
        get_db().execute(
            "INSERT INTO exam_answer(session_id, question_id, part, points, response,"
            " is_correct, score, graded_by, grade_detail, answered_at, updated_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))",
            (sess, self.qid, "A", 10, "0", 0, 0, "rule", "{}"))
        del exam_paper

    def test_eligible_low_score_zero_papers(self):
        from packages.practicum import icebreaker

        offer = icebreaker.evaluate(self.exp, "PY-WEEK-2026W52")
        self.assertTrue(offer.eligible)
        self.assertLess(offer.pre_score_pct, 60)
        self.assertEqual(offer.n_submitted_papers, 0)
        started = icebreaker.start_micro_paper(self.exp, "PY-WEEK-2026W52")
        self.assertTrue(started["ok"])
        self.assertEqual(started["purpose"], "icebreaker")
        self.assertEqual(len(started["questions"]), 1)

    def test_control_not_eligible(self):
        from packages.practicum import icebreaker

        ctrl = state_repo.upsert_student("CIB1", "对照", "PY-WEEK-2026W52", "对照班")
        offer = icebreaker.evaluate(ctrl, "PY-WEEK-2026W52")
        self.assertFalse(offer.eligible)


class GitTelemetryTest(unittest.TestCase):
    def test_author_committer_mismatch_and_bulk(self):
        from packages.practicum.audit.git_telemetry import audit_repo

        with tempfile.TemporaryDirectory() as d:
            repo = Path(d) / "r"
            repo.mkdir()
            _git(repo, "init")
            _git(repo, "config", "user.email", "s@x")
            _git(repo, "config", "user.name", "Stu")
            (repo / "OWNERS.yaml").write_text("owners: [a,b]\n", encoding="utf-8")
            (repo / "AI_USAGE.md").write_text("是否使用AI：否\n", encoding="utf-8")
            (repo / "tests").mkdir()
            (repo / "tests" / "test_a.py").write_text("def test_ok():\n    assert True\n",
                                                       encoding="utf-8")
            (repo / "f.txt").write_text("1\n", encoding="utf-8")
            _git(repo, "add", ".")
            # author != committer
            _git(repo, "commit", "-m", "c1", date="2026-12-22T10:00:00+08:00",
                 author="Stu <stu@x>", committer="Proxy <proxy@x>")
            # 同一秒批量
            for i in range(5):
                (repo / "f.txt").write_text(f"{i}\n", encoding="utf-8")
                _git(repo, "add", "f.txt")
                _git(repo, "commit", "-m", f"b{i}", date="2026-12-22T11:00:00+08:00",
                     author="Stu <stu@x>", committer="Stu <stu@x>")
            res = audit_repo(repo, sid="2026001")
            self.assertTrue(res.ok)
            self.assertGreaterEqual(res.n_mismatch, 1)
            self.assertGreaterEqual(res.n_bulk_clusters, 1)
            kinds = {f.kind for f in res.findings}
            self.assertIn("author_committer_mismatch", kinds)
            self.assertTrue(
                "same_second_cluster" in kinds or "bulk_commit_window" in kinds)
            self.assertLess(res.score, 1.0)


class AuditAndIeeeTest(DBTestCase):
    def setUp(self):
        super().setUp()
        self.exp = state_repo.upsert_student("EA1", "红灯", "PY-WEEK-2026W52", "实验班")
        self.ctrl = state_repo.upsert_student("CA1", "对照", "PY-WEEK-2026W52", "对照班")
        # 前测低分
        eid = get_db().execute(
            "INSERT INTO exam(code, title, duration_min, status, total_score, paper,"
            " shuffle, note, created_at) VALUES(?,?,?,?,?,?,?,?,datetime('now'))",
            ("PY-WEEK-PRE", "前测", 60, "published", 100.0, "{}", 0, ""))
        get_db().execute(
            "INSERT INTO exam_session(exam_id, student_id, token, started_at, deadline_at,"
            " submitted_at, status, item_order, total_score)"
            " VALUES(?,?,?,datetime('now'),datetime('now'),datetime('now'),"
            " 'submitted','[]',40)",
            (eid, self.exp, "t1"))

    def test_quadrant_red_and_digest_and_export(self):
        from packages.practicum.audit import analytics, exception_digest, ieee_export

        rows = analytics.classify_students("PY-WEEK-2026W52")
        red = [r for r in rows if r["sid"] == "EA1"][0]
        self.assertEqual(red["quadrant"], "red")
        digest = exception_digest.build_digest("PY-WEEK-2026W52")
        self.assertGreaterEqual(digest["metrics"]["n_nudges"], 1)
        with tempfile.TemporaryDirectory() as d:
            written = exception_digest.write_digest(digest, d)
            self.assertTrue(Path(written["json"]).exists())
            self.assertTrue(Path(written["md"]).exists())
            exp = ieee_export.write_research_export("PY-WEEK-2026W52", d)
            ancova = Path(exp["files"]["ancova"]["path"])
            self.assertTrue(ancova.exists())
            with open(ancova, encoding="utf-8-sig") as f:
                reader = csv.DictReader(f)
                cols = reader.fieldnames or []
            self.assertIn("pre_score", cols)
            self.assertIn("post_score", cols)
            self.assertIn("group", cols)


class PrSocraticGateTest(DBTestCase, OfflineLLMMixin):
    def test_open_answer_offline_fallback(self):
        from packages.agents import pr_gate
        from packages.tools import code_socratic

        code = "def f(xs=[]):\n    xs.append(1)\n    return xs\n"
        name, q = code_socratic.fallback_question(code)
        self.assertEqual(name, "mutable_default_arg")
        self.assertIn("可变", q)

        g = pr_gate.open_gate(
            student_sid="2026001", pr_ref="PR#1", diff_excerpt=code,
            course_code="PY-WEEK-2026W52")
        self.assertEqual(g.status, "open")
        self.assertEqual(g.pattern_hit, "mutable_default_arg")
        self.assertEqual(g.question_source, "rules")  # OfflineClient → degraded

        bad = pr_gate.answer_gate(g.id, "不知道")
        self.assertEqual(bad.status, "needs_revision")

        g2 = pr_gate.open_gate(
            student_sid="2026001", pr_ref="PR#2", diff_excerpt=code)
        good = pr_gate.answer_gate(
            g2.id,
            "可变默认参数在多次调用之间共享同一个列表对象，应该用 None 作默认，"
            "在函数体内每次新建列表。")
        self.assertEqual(good.status, "passed")

    def test_yield_and_utf8_patterns(self):
        from packages.tools import code_socratic

        self.assertEqual(
            code_socratic.fallback_question("def g():\n    yield 1\n")[0],
            "generator_yield")
        self.assertEqual(
            code_socratic.fallback_question("open('a.csv', encoding='utf-8-sig')")[0],
            "utf8_sig_encoding")


class LayeringPracticumStillClean(unittest.TestCase):
    def test_practicum_no_llm_agents(self):
        import ast

        for f in (ROOT / "packages" / "practicum").rglob("*.py"):
            tree = ast.parse(f.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                mods = []
                if isinstance(node, ast.Import):
                    mods = [a.name for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.module:
                    mods = [node.module]
                for m in mods:
                    self.assertFalse(
                        m.startswith(("packages.llm", "packages.agents")),
                        f"{f} 引用了 {m}")


if __name__ == "__main__":
    unittest.main()
