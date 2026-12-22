"""专周：名单与规格校验、迁移判分（含截止与幂等）、口述抽样可复算、导出口径。"""
from __future__ import annotations

import ast
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from base import ROOT, DBTestCase

from packages.practicum import config as pconfig


def _git(repo: Path, *args: str, date: str | None = None) -> str:
    env = {"GIT_AUTHOR_NAME": "s", "GIT_AUTHOR_EMAIL": "s@x", "GIT_COMMITTER_NAME": "s",
           "GIT_COMMITTER_EMAIL": "s@x", "PATH": "/usr/bin:/bin"}
    if date:
        env.update(GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                          env=env, check=True).stdout.strip()


class SpecAndRosterTest(unittest.TestCase):
    def test_real_spec_kps_exist_in_python_course(self):
        import yaml

        spec = pconfig.load_spec("py-week-2026w52")
        course = (ROOT / "data" / "seed" / "course_py.yaml").read_text(encoding="utf-8")
        codes = {line.strip("- ").split("|")[0].strip() for line in course.splitlines()
                 if "|" in line and line.strip().startswith("- PY")}
        self.assertTrue(set(spec.kps) <= codes, set(spec.kps) - codes)
        self.assertEqual(len(spec.tasks), len(spec.kps))
        # 公开规格里不许出现答案字段（仓库是公开的）
        raw = yaml.safe_load(pconfig.spec_path("py-week-2026w52").read_text(encoding="utf-8"))
        self.assertNotIn("answer", str(raw))

    def test_student_template_matches_spec(self):
        spec = pconfig.load_spec("py-week-2026w52")
        tpl = ROOT / "data" / "practicum" / "student-template"
        for t in spec.tasks:
            d = tpl / t.path
            for f in ("README.md", "solution.py", "test_public.py", "AI_USAGE.md"):
                self.assertTrue((d / f).exists(), f"{t.code} 缺 {f}")

    def test_roster_normalizes_and_validates(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "r.yaml"
            p.write_text("students:\n"
                         "  - {sid: '1', name: a, klass: exp, gitee_repo: 'https://gitee.com/u/py-week-1.git'}\n"
                         "  - {sid: '2', name: b, klass: ctrl}\n", encoding="utf-8")
            r = pconfig.load_roster(p)
            self.assertEqual(r[0].gitee_repo, "u/py-week-1")
            self.assertEqual(r[1].gitee_repo, "")
            p.write_text("students:\n  - {sid: '1', name: a, klass: exp}\n"
                         "  - {sid: '1', name: b, klass: exp}\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                pconfig.load_roster(p)
            p.write_text("students:\n  - {sid: '1', name: a, klass: 实验班}\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                pconfig.load_roster(p)


class LayeringTest(unittest.TestCase):
    def test_practicum_never_imports_llm_or_agents(self):
        for f in (ROOT / "packages" / "practicum").glob("*.py"):
            tree = ast.parse(f.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                mods = []
                if isinstance(node, ast.Import):
                    mods = [a.name for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.module:
                    mods = [node.module]
                for m in mods:
                    self.assertFalse(m.startswith(("packages.llm", "packages.agents")),
                                     f"{f.name} 引用了 {m}：判分与抽样必须可复算")


class PracticumFlowTest(DBTestCase):
    def setUp(self):
        super().setUp()
        from packages.graph import repo as g

        cid = g.upsert_course("PYT", "Python 测试课", 2)
        self.kp1 = g.upsert_kp(cid, "PY-T1", "列表", "")
        self.kp2 = g.upsert_kp(cid, "PY-T2", "字典", "")
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.work, self.priv = base / "work", base / "private"
        (self.priv / "hidden_tests").mkdir(parents=True)
        (self.priv / "hidden_tests" / "t1.py").write_text(
            "import unittest\nfrom solution import double\n"
            "class H(unittest.TestCase):\n"
            "    def test_a(self):\n        self.assertEqual(double(2), 4)\n"
            "    def test_b(self):\n        self.assertEqual(double(-1), -2)\n", encoding="utf-8")
        self.spec = pconfig.PracticumSpec(
            code="PY-TEST", name="测试专周", start="2026-12-21", end="2026-12-25",
            deadline="2026-12-24T22:00:00+08:00", kps=["PY-T1", "PY-T2"],
            tasks=[pconfig.TransferTask("T-1", "PY-T1", "tasks/t1", "t1.py")], papers={})
        self.roster = [pconfig.RosterEntry("1001", "甲", "exp", "u/py-week-1001"),
                       pconfig.RosterEntry("2001", "乙", "ctrl", "")]
        self.patches = [mock.patch("packages.practicum.gitee.WORK_DIR", self.work),
                        mock.patch("packages.practicum.export.WORK_DIR", self.work),
                        mock.patch("packages.practicum.runner.PRIVATE_DIR", self.priv),
                        mock.patch("packages.practicum.bootstrap.PRIVATE_DIR", self.priv)]
        for p in self.patches:
            p.start()
        from packages.practicum import bootstrap

        bootstrap.init(self.spec, self.roster, import_papers=False)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()
        super().tearDown()

    def _student_repo(self) -> Path:
        from packages.practicum import gitee

        repo = gitee.repo_dir(self.spec.code, "1001")
        (repo / "tasks" / "t1").mkdir(parents=True)
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        return repo

    def _commit(self, repo: Path, body: str, date: str, ai: str = "否") -> None:
        (repo / "tasks" / "t1" / "solution.py").write_text(body, encoding="utf-8")
        (repo / "tasks" / "t1" / "AI_USAGE.md").write_text(f"是否使用AI：{ai}\n", encoding="utf-8")
        _git(repo, "add", "-A")
        _git(repo, "commit", "-qm", "x", date=date)

    def test_grade_uses_deadline_commit_and_is_idempotent(self):
        from packages.practicum import runner
        from packages.state import repo as srepo

        repo = self._student_repo()
        self._commit(repo, "def double(x):\n    return x + x\n", "2026-12-23T10:00:00+08:00", ai="是")
        # 截止后提交了错误版本：不应计入
        self._commit(repo, "def double(x):\n    return 0\n", "2026-12-25T09:00:00+08:00")
        res = runner.grade_one(self.spec, self.roster[0], self.spec.tasks[0], sandbox="local")
        self.assertEqual(res.status, "passed", res.detail)
        self.assertEqual(res.ai_used, 1)
        again = runner.grade_one(self.spec, self.roster[0], self.spec.tasks[0], sandbox="local")
        self.assertEqual(again.event_id, res.event_id)
        st = srepo.get_student_by_sid("1001")
        labs = srepo.list_events(student_id=st["id"], event_type="lab")
        self.assertEqual(len(labs), 1)
        self.assertEqual(labs[0]["is_correct"], 1)

    def test_failed_and_missing_and_undetermined(self):
        from packages.practicum import runner
        from packages.state import repo as srepo

        res = runner.grade_one(self.spec, self.roster[0], self.spec.tasks[0], sandbox="local")
        self.assertEqual(res.status, "missing")            # 还没同步：不写事件
        repo = self._student_repo()
        self._commit(repo, "def double(x):\n    return x * 3\n", "2026-12-22T10:00:00+08:00")
        res = runner.grade_one(self.spec, self.roster[0], self.spec.tasks[0], sandbox="local")
        self.assertEqual(res.status, "failed")
        (self.priv / "hidden_tests" / "t1.py").unlink()
        self.spec.tasks[0].code = "T-1b"                    # 换个任务代码，避免幂等命中
        res = runner.grade_one(self.spec, self.roster[0], self.spec.tasks[0], sandbox="local")
        self.assertEqual(res.status, "undetermined")       # 判不了：不写事件
        st = srepo.get_student_by_sid("1001")
        self.assertEqual(len(srepo.list_events(student_id=st["id"], event_type="lab")), 1)

    def test_oral_sample_is_reproducible_and_recorded(self):
        from packages.practicum import oral

        a = oral.sample(self.spec, self.roster, "4711", k=1, write=False)
        b = oral.sample(self.spec, self.roster, "4711", k=1, write=False)
        self.assertEqual([(p.sid, p.kp) for p in a], [(p.sid, p.kp) for p in b])
        self.assertEqual({p.sid for p in a}, {"1001"})      # 对照班不抽
        oral.sample(self.spec, self.roster, "4711", k=1)
        eid = oral.record_score(self.spec, "1001", a[0].kp, 3, "T001", question="为什么用切片")
        self.assertGreater(eid, 0)
        with self.assertRaises(ValueError):
            oral.record_score(self.spec, "1001", a[0].kp, 5, "T001")
        with self.assertRaises(ValueError):
            oral.record_score(self.spec, "1001", a[0].kp, 2, "")

    def test_export_maps_hint_levels_and_pseudonymizes(self):
        from packages.practicum import export, oral
        from packages.state import repo as srepo
        from packages.state import tracker

        sid = srepo.get_student_by_sid("1001")["id"]
        tracker.record(sid, "quiz", self.kp1, True, "quiz", "paper:1#question:1")
        tracker.record(sid, "escalation", self.kp1, None, "ask", "solve:1#step:0",
                       payload={"level": 2})
        tracker.record(sid, "practice", self.kp1, True, "ask", "solve:1#step:0")
        tracker.record(sid, "ask_turn", self.kp2, True, "ask", "session:9")
        tracker.record(sid, "quiz", self.kp2, False, "quiz", "paper:2#question:5")
        tracker.record(sid, "lab", self.kp1, True, "practicum", "practicum:PY-TEST#task:T-1#commit:abc",
                       payload={"ai_used": 1})
        oral.record_score(self.spec, "1001", "PY-T1", 2, "T001")
        data = export.build(self.spec, self.roster)
        ev = data["events"]
        attempts = [e for e in ev if e["event_type"] == "attempt"]
        self.assertEqual([e["hint_level"] for e in attempts], [0, 2, 1, 0])
        self.assertEqual({e["student_id"] for e in ev}, {"E01"})
        tr = [e for e in ev if e["event_type"] == "transfer"]
        self.assertEqual((tr[0]["correct"], tr[0]["ai_used"]), (1, 1))
        self.assertEqual(data["oral"][0]["score_0_4"], 2)
        self.assertEqual(data["oral"][0]["sampled"], 0)
        self.assertEqual({s["student_id"] for s in data["students"]}, {"E01", "C01"})
        with tempfile.TemporaryDirectory() as d:
            m = export.write(self.spec, self.roster, d)
            self.assertIn("events.csv", m["files"])
            self.assertNotIn("1001", (Path(d) / "events.csv").read_text(encoding="utf-8"))
        self.assertTrue((self.work / "PY-TEST" / "mapping.local.csv").exists())


if __name__ == "__main__":
    unittest.main()
