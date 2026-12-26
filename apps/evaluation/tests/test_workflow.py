"""对独立临时 SQLite 库执行，不修改本机演示数据。"""
import os
import csv
import io
import sqlite3
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from PIL import Image, PngImagePlugin
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from apps.evaluation.api import create_app
from apps.evaluation import backup
from packages.adapters.evaluation import EvaluationAdapter, verified_persist
from packages.core.db import Database
from packages.evaluation.agreement import icc_absolute, summarize

BASE = "/api/evaluation"


def later(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        env = patch.dict(os.environ, EV_DEMO_DATABASE_URL="sqlite:///"+(Path(tmp.name)/"evaluation.db").as_posix(),
                         EV_MINIO_ENDPOINT="")
        env.start()
        self.addCleanup(env.stop)
        stack = TestClient(create_app(True))
        self.client = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.tokens = {}
        self.board = self.call("mentor", "/workspace?role=mentor")
        self.plan = next(t["id"] for t in self.board["tasks"] if t["state"] == "submitted")
        self.path = "/milestones/" + self.plan
        self.decision = dict(revision=1, confirmed=True, action="dispatch")

    def call(self, who, path, body=None, status=200, form=None):
        if who and who not in self.tokens:
            self.tokens[who] = self.client.post(BASE+"/demo/"+who, json={}).json()["data"]["token"]
        headers = {"Authorization": "Bearer "+self.tokens[who]} if who else {}
        if body is not None or form is not None:
            response = self.client.post(BASE+path, json=body, data=form, headers=headers)
        else:
            response = self.client.get(BASE+path, headers=headers)
        self.assertEqual(response.status_code, status, (who, path, response.text[:300]))
        self.last_status = response.status_code
        return response.json()["data"]

    def http(self, who, path, **kwargs):
        if who not in self.tokens:
            self.call(who, "/session")
        return self.client.request("POST" if kwargs else "GET", BASE+path,
            headers={"Authorization": "Bearer "+self.tokens[who]}, **kwargs)

    def test_import_demo_students(self):
        path = "/students/import"
        row = "EV-D009,示例九,2023级,演示班"
        text = "学号,姓名,年级,班级\n" + row
        payload = dict(text=text, confirm=True)
        self.call("student", path, payload, status=403)
        self.call("mentor", path, dict(text=text+"\n"+row, confirm=True), status=422)
        self.assertEqual(self.call("mentor", path, dict(text=text))[0]["name"], "示例九")
        self.assertNotIn("EV-D009", self.call("mentor", "/workspace?role=mentor")["students"])
        self.call("mentor", path, payload)
        self.call("mentor", path, payload, status=422)
        self.assertEqual(self.call("EV-D009", "/workspace?role=student")["projects"], [])
        data = dict(self.project(), duties={"EV-D009":"开发"}, lead="EV-D009")
        key = self.call("mentor", "/projects", data)["id"]
        projects = self.call("EV-D009", "/workspace?role=student")["projects"]
        self.assertEqual([p["id"] for p in projects], [key])
        self.assertTrue(projects[0]["can_submit"])
        self.assertEqual(projects[0]["members"][0]["profile"]["klass"], "演示班")

    def test_student_profiles(self):
        members = self.board["projects"][0]["members"]
        self.assertTrue(all(m["profile"]["sid"].startswith("EV-S") for m in members))
        student = self.call("student", "/workspace?role=student")
        self.assertTrue(student["projects"])
        for project in student["projects"]:
            for member in project["members"]:
                if member["subject"] == "student":
                    self.assertEqual(member["profile"]["sid"], "EV-S01")
                else:
                    self.assertNotIn("profile", member)
        self.assertFalse(self.call("alpha", "/workspace?role=mentor")["projects"])

    def test_platform_roster(self):
        from apps.evaluation.roster import enrich
        path = self.directory / "platform.db"
        mapping = self.directory / "map.json"
        mapping.write_text('{"account":"001"}', encoding="utf-8")
        with closing(sqlite3.connect(path)) as db:
            db.executescript((Path(__file__).resolve().parents[3] / "migrations/001_init.sql").read_text("utf8"))
            db.executescript("""
                INSERT INTO student(id,sid,name,cohort,klass) VALUES(1,'001','Test','2023','A');
                INSERT INTO project(id,code,name,ptype) VALUES(1,'P','Project','demo');
                INSERT INTO project_member(project_id,student_id) VALUES(1,1);
            """)
        projects = [dict(code="local", source_code=code, members=[dict(subject="account"), dict(subject="001")])
                    for code in ("P", "Q")]
        with patch.dict(os.environ, EV_PLATFORM_SQLITE=str(path), EV_STUDENT_MAP_FILE=str(mapping)):
            enrich(projects, "mentor", "teacher", False)
            self.assertEqual(projects[0]["members"][0]["profile"],
                             dict(sid="001", name="Test", cohort="2023", klass="A"))
            self.assertIsNone(projects[0]["members"][1]["profile"])
            self.assertIsNone(projects[1]["members"][0]["profile"])
            mapping.write_text("{}", encoding="utf8")
            enrich(projects, "mentor", "teacher", False)
            self.assertIsNone(projects[0]["members"][0]["profile"])

    def project(self):
        return dict(team="示例组", source_code="PRJ-AGV", duties={"student": "实现", "third": "复核"}, lead="third")

    def submit(self, who, path, revision=0, status=200):
        return self.call(who, path+"/versions", form=dict(summary="匿名摘要", changes="更新报告",
                         revision=revision, checked="true"), status=status)

    def review(self, path, scores=(3, 3)):
        self.call("mentor", path+"/decision", self.decision)
        self.call("mentor", path+"/decision", self.decision, 409)
        def assigned():
            return [(k, j) for k in ("alpha", "beta", "gamma") for j in self.call(k, "/reviews/mine")]
        jobs = assigned()
        self.assertEqual(len(jobs), 2)
        for i, (who, j) in enumerate(jobs):
            self.assertEqual(set(j), {"id", "rubric", "summary"})
            url = "/reviews/"+j["id"]+"/scores"
            marks = [dict(mark=scores[i], reason="对照结果")]*5
            self.call(jobs[1-i][0], url, marks, 403)
            self.call(who, url, marks[:4], 422)
            self.call(who, url, marks)
            self.call(who, url, marks, 409)
            if not i:
                self.assertNotIn("reviews", self.call("mentor", path+"/versions?role=mentor")[0])
        return assigned()

    def accepted(self, path):
        self.assertFalse(self.review(path))
        self.call("mentor", path+"/decision", dict(self.decision, action="accept", note="内部事项"))
        return "/versions/"+self.call("mentor", path+"/versions?role=mentor")[0]["id"]

    def test_duplicate_simultaneous_scores(self):
        self.call("mentor", self.path+"/decision", self.decision)
        who, job = next((user, j) for user in ("alpha", "beta", "gamma")
                        for j in self.call(user, "/reviews/mine"))
        url = "/reviews/"+job["id"]+"/scores"
        gate = Barrier(4, timeout=10)

        def send(_):
            gate.wait()
            return self.http(who, url, json=[dict(mark=3, reason="模拟同时提交")]*5).status_code

        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(send, range(4))), [200, 409, 409, 409])
        self.assertFalse(self.call(who, "/reviews/mine"))
        with closing(sqlite3.connect(self.directory/"evaluation.db")) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM ev_review").fetchone()[0], 1)
            self.assertEqual(db.execute(
                "SELECT COUNT(*) FROM ev_audit WHERE action = '提交量规'").fetchone()[0], 1)

    def test_audit_failure_rolls_back_score(self):
        self.call("mentor", self.path+"/decision", self.decision)
        who, job = next((user, j) for user in ("alpha", "beta", "gamma")
                        for j in self.call(user, "/reviews/mine"))
        url = "/reviews/"+job["id"]+"/scores"
        body = [dict(mark=4, reason="失败后重试")]*5
        with closing(sqlite3.connect(self.directory/"evaluation.db")) as db:
            db.execute("""CREATE TRIGGER audit_fault BEFORE INSERT ON ev_audit
                WHEN NEW.action = '提交量规' BEGIN SELECT RAISE(ABORT, 'audit failure'); END""")
            with self.assertRaises(IntegrityError):
                self.http(who, url, json=body)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM ev_review").fetchone()[0], 0)
            self.assertEqual(db.execute(
                "SELECT COUNT(*) FROM ev_audit WHERE action = '登记独立评分'").fetchone()[0], 0)
            db.execute("DROP TRIGGER audit_fault")
        self.assertEqual(self.call(who, "/reviews/mine")[0]["id"], job["id"])
        self.call(who, url, body)

    def test_revocation_invalidates_open_job(self):
        self.call("mentor", self.path+"/decision", self.decision)
        who, job = next((user, j) for user in ("alpha", "beta", "gamma")
                        for j in self.call(user, "/reviews/mine"))
        url = "/reviews/"+job["id"]
        with closing(sqlite3.connect(self.directory/"evaluation.db")) as db, db:
            db.execute("DELETE FROM ev_role_grant WHERE subject=? AND role='reviewer'", (who,))
        self.assertFalse(self.call(who, "/reviews/mine"))
        self.call(who, url+"/scores", [dict(mark=3, reason="已撤权")]*5, 403)
        self.call(who, url+"/pages/1", status=403)
        self.call(who, url+"/reports", dict(kind="summary", confirmed=True), 403)
        self.call(who, "/reviews/absent/pages/1", status=404)

    def test_scope_and_scheduling_rights(self):
        self.call(None, "/workspace?role=mentor", status=401)
        self.call("student", "/projects", self.project(), 403)
        self.call("member", "/agreement", status=403)
        self.call("third", self.path+"/versions?role=student", status=403)
        self.call("student", self.path+"/decision", self.decision, 403)
        self.assertFalse(self.call("alpha", "/defenses/mine"))
        self.assertFalse(self.call("judge", "/reviews/mine"))
        self.call("mentor", "/projects", dict(self.project(), lead="member"), 422)
        self.call("mentor", "/projects", dict(self.project(), duties={"mentor": "测试"}, lead="mentor"), 422)

    def test_team_membership_changes(self):
        key = self.call("mentor", "/projects", self.project())["id"]
        team = "/projects/"+key+"/team"
        plan = dict(project_id=key, title="调整团队", due=later(90), point="T3",
                    instructions="验证", task_code="T-AGV-3", dims=self.board["rubric"])
        path = "/milestones/"+self.call("mentor", "/milestones", plan)["id"]
        edit = dict(duties={"student":"设计","member":"测试"}, lead="member", revision=1)
        self.call("student", team, edit, 403)
        self.call("mentor", team, edit)
        self.call("mentor", team, dict(edit, duties={"member":"测试"}), 409)
        self.call("third", path+"/versions?role=student", status=403)
        work = dict(work="验证", evidence="记录", number=1)
        self.call("third", path+"/contributions/me", work, 403)
        self.call("member", path+"/contributions/me", work)
        self.call("mentor", team, dict(revision=2, duties={"student":"设计"}, lead="student"), 409)
        self.submit("member", path)
        self.call("mentor", team, dict(edit, revision=2, duties={"member":"测试"}), 409)
        self.call("mentor", team, dict(edit, revision=2, lead="student"))
        board = self.call("mentor", "/workspace?role=mentor")
        project = next(p for p in board["projects"] if p["id"] == key)
        self.assertEqual(project["team_limits"], {"submitted":True, "contributors":["member"]})
        self.assertEqual(project["team_revision"], 3)

    def test_source_task_rubric_members_and_snapshots(self):
        team = self.project()
        key = self.call("mentor", "/projects", team)["id"]
        rubric = self.board["rubric"]
        plan = dict(project_id=key, title="障碍物", due=later(90), point="T3",
                    instructions="对比基线", task_code="T-VIS-3", dims=rubric)
        self.call("mentor", "/milestones", plan, 422)
        plan["task_code"] = "T-AGV-3"
        rubric[0][1] = 25
        self.call("mentor", "/milestones", plan, 422)
        rubric[3][1] = 15
        rubric[0][4] = "能解释失败"
        saved = self.call("mentor", "/milestones", plan)["id"]
        path = "/milestones/"+saved
        self.call("member", path+"/versions?role=student", status=403)
        self.submit("student", path, status=403)
        work = dict(work="采样对照", evidence="图 2", number=1)
        self.call("student", path+"/contributions/me", work)
        self.submit("third", path)
        self.call("student", path+"/contributions/me", work, 409)
        edits = dict(duties={"third":"测试", "student":"复现"}, lead="student", revision=1)
        self.call("mentor", "/projects/"+key+"/team", edits)
        self.call("mentor", "/projects/"+key+"/team", edits, 409)
        self.submit("third", path, 1, 403)
        self.submit("student", path, 1)
        v2, v1 = self.call("student", path+"/versions?role=student")
        self.assertEqual(v1["contributions"][0]["work"], work["work"])
        self.assertFalse(v2["contributions"])
        self.assertEqual(v1["members"][0]["duty"], "实现")
        self.assertEqual(v2["members"][0]["duty"], "测试")
        task = next(t for t in self.call("third","/workspace?role=student")["tasks"] if t["id"] == saved)
        self.assertEqual(task["rubric"]["dims"], rubric)
        self.assertTrue(task["source_task"].startswith("T-AGV-3 "))

    def test_equal_threshold_and_locked_version(self):
        self.call("mentor", self.path+"/decision", self.decision)
        self.submit("student", self.path, 1, 409)
        jobs = [(name, job) for name in ("alpha", "beta", "gamma")
                for job in self.call(name, "/reviews/mine")]
        for (name, job), marks in zip(jobs, [[3]*5, [3,3,3,5,3]], strict=True):
            self.call(name, "/reviews/"+job["id"]+"/scores",
                      [dict(mark=m, reason="符合描述") for m in marks])
        current = next(t for t in self.call("mentor", "/workspace?role=mentor")["tasks"]
                       if t["id"] == self.plan)
        self.assertEqual(current["state"], "pending")
        for who in ("alpha", "beta", "gamma"):
            self.assertFalse(self.call(who, "/reviews/mine"))

    def test_extra_review_and_return(self):
        third = self.review(self.path, (3, 4))
        self.assertEqual(len(third), 1)
        self.assertEqual(set(third[0][1]), {"id","summary","rubric"})
        self.call("mentor", self.path+"/decision", dict(self.decision, action="accept"), 409)
        who, job = third[0]
        url = "/reviews/"+job["id"]+"/scores"
        marks = [dict(mark=5,reason="可信")]*5
        self.call(who, url, marks[:4], 422)
        self.assertEqual(self.call(who, "/reviews/mine")[0]["id"], job["id"])
        self.call(who, url, marks)
        self.call(who, url, marks, 409)
        with closing(sqlite3.connect(self.directory/"evaluation.db")) as db:
            self.assertEqual(db.execute("SELECT state FROM ev_plan WHERE id=?", (self.plan,)).fetchone()[0],
                             "pending")
            self.assertEqual(db.execute("SELECT COUNT(*) FROM ev_audit WHERE action='待导师验收' "
                             "AND target=?", (self.plan,)).fetchone()[0], 1)
        result = self.call("admin", "/agreement")[0]
        self.assertEqual((result["works"], result["complete"], result["icc"]), (1,1,None))
        self.call("mentor", self.path+"/decision", dict(self.decision, action="return",note="补证据"))
        self.submit("student", self.path, 1)
        new, old = self.call("mentor", self.path+"/versions?role=mentor")
        self.assertEqual(len(old["reviews"]), 3)
        self.assertNotIn("reviews", new)
        self.assertFalse(self.call("admin","/agreement"))

    def test_feedback_defense_and_overlap(self):
        path = self.accepted(self.path)
        advice = dict(advice="补充失败样本",dimension=3)
        self.call("member", path+"/feedback", advice, 403)
        self.call("mentor", path+"/feedback", advice)
        self.call("mentor", path+"/feedback", advice, 409)
        slot = dict(judge="judge",starts=later(-2),ends=later(30),room="教室 1")
        self.call("mentor", path+"/defenses", dict(slot,judge="alpha"),422)
        session = self.call("mentor", path+"/defenses", slot)["id"]
        second = "/milestones/"+next(t["id"] for t in self.board["tasks"] if t["state"]=="open")
        self.submit("student", second)
        other = self.accepted(second)
        self.call("mentor", other+"/defenses", dict(slot,room="教室 2"),409)
        self.assertEqual(len(self.call("judge", "/defenses/mine")),1)
        record = dict(mark=5, question="为何超时", answer="网络中断")
        url = "/defenses/"+session+"/records"
        self.call("alpha", url, record,403)
        self.call("judge", url, record)
        self.call("judge", url, record,409)
        student = self.call("member",self.path+"/versions?role=student")[0]
        self.assertEqual(student["feedback"][0]["advice"],advice["advice"])
        self.assertEqual(student["decision"]["note"],"")
        self.assertNotIn("reviews", student)
        self.assertNotIn("record", student["defense"])
        mentor = self.call("mentor",self.path+"/versions?role=mentor")[0]
        self.assertEqual(mentor["defense"]["record"]["mark"],5)
        self.assertEqual([r["weighted"] for r in mentor["reviews"]],[300,300])


    def allocation(self, key="student", value=4.25):
        return dict(rule="核对个人样本表",confirmed=True,items=[dict(member_key=key,value=value)])

    def test_growth_private_and_scoped(self):
        for who in ("mentor", "alpha", "admin", "third"):
            self.call(who, "/growth", status=403)
        task = next(t for t in self.board["tasks"] if t["state"] == "open")
        self.call("member", "/milestones/"+task["id"]+"/contributions/me",
                  dict(number=1, work="本人记录", evidence="仅成员证据"))
        version = self.accepted(self.path)
        self.call("mentor", version+"/feedback", dict(advice="核实样本", dimension=3))
        self.call("mentor", "/results/"+version.split("/")[-1]+"/allocations", self.allocation())
        student = self.call("student", "/growth")
        other = self.call("member", "/growth?subject=student")
        self.assertTrue(all(r["value"] is None for r in other))
        self.assertIn("仅成员证据", str(other))
        self.assertNotIn("仅成员证据", str(student))
        self.assertNotIn("内部事项", str(student))
        row = next(r for r in student if r["id"] == self.plan)
        self.assertEqual(float(row["value"]), 4.25)
        self.assertEqual(row["feedback"][0]["text"], "核实样本")
        self.assertNotIn("reviews", row)

    def test_dashboard(self):
        for who in ("student", "alpha", "admin"):
            self.call(who, "/dashboard", status=403)
        def selected():
            return next(row for row in self.call("mentor", "/dashboard") if row["id"] == self.plan)
        self.assertIsNone(selected()["score"])
        v = self.accepted(self.path).split("/")[-1]
        self.assertEqual(float(selected()["score"]), 3)
        self.assertEqual(len(selected()["dimensions"]), 5)
        self.call("mentor", "/results/"+v+"/allocations", self.allocation())
        row = selected()
        self.assertEqual([float(m["value"]) for m in row["members"] if m["value"] is not None], [4.25])
        self.assertNotIn("reviewer", str(row))

    def test_individual_feedback_boundaries(self):
        v = self.accepted(self.path).split("/")[-1]
        path = "/results/"+v
        payload = self.allocation()
        items = payload["items"]
        items.append(self.allocation("member", 3.5)["items"][0])
        for i, item in enumerate(items):
            item["personal_feedback"] = dict(strength=f"独立核对{i}", next_step=f"复现步骤{i}")
        url = path+"/allocations"
        items[0]["personal_feedback"]["strength"] = " "
        self.call("mentor", url, payload, 422)
        self.assertFalse(self.call("admin", "/signals"))
        items[0]["personal_feedback"]["strength"] = "独立核对0"
        self.call("mentor", url, payload)
        self.call("mentor", url, payload)
        self.assertEqual(len(self.call("admin", "/signals")), 2)
        for i, who in enumerate(("student", "member")):
            receipt = self.call(who, path+"/mine")
            self.assertEqual(receipt["personal_feedback"], items[i]["personal_feedback"])
            growth = str(self.call(who, "/growth"))
            self.assertIn(f"复现步骤{i}", growth)
            self.assertNotIn(f"复现步骤{1-i}", growth)
            self.assertNotIn(payload["rule"], growth+str(receipt))
        for who, target in [("admin","/signals"), ("mentor","/dashboard"),
                            ("student",self.path+"/versions?role=student")]:
            self.assertNotIn("独立核对", str(self.call(who, target)))
        export = self.http("research","/study/exports?study_key=demo-edu03&point=all")
        self.assertEqual(export.status_code, 200)
        self.assertNotIn("独立核对", export.content.decode("utf8"))
        items[0]["personal_feedback"]["strength"] = "改写"
        self.call("mentor", url, payload, 409)

    def test_allocation_is_explicit_private_and_idempotent(self):
        v = self.accepted(self.path).split("/")[-1]
        path = "/results/"+v
        url = path+"/allocations"
        self.assertFalse(self.call("admin","/signals"))
        self.call("mentor", url, self.allocation("third"),422)
        self.call("mentor", url, self.allocation(value=5.01),422)
        self.call("mentor", url, self.allocation(value=3.3333),422)
        self.call("mentor", url, dict(self.allocation(),confirmed=False),422)
        self.call("mentor", url, self.allocation())
        self.call("mentor", url, self.allocation())
        self.call("mentor", url, self.allocation(value=2.5),409)
        self.assertEqual(len(self.call("admin","/signals")),1)
        self.assertIsNone(self.call("member",path+"/mine"))
        self.assertEqual(float(self.call("student",path+"/mine")["value"]),4.25)
        self.call("third",path+"/mine",status=403)
        self.assertNotIn("核对个人样本表",str(self.call("member",self.path+"/versions?role=student")))

    def test_unauthorized_roles(self):
        v = self.accepted(self.path).split("/")[-1]
        no_mentor = ("student","third","judge","admin","research","alpha")
        no_student = ("mentor","third","judge","admin","research","alpha")
        no_admin = ("student","third","judge","mentor","research","alpha")
        team = self.project()
        key = self.call("mentor","/projects",team)["id"]
        upload = dict(text="学号,姓名,年级,班级\nEV-D888,模拟,2023级,测试班",confirm=True)
        checks = [
            ("/study/exports?study_key=demo-edu03&point=T3",None,("student","member","judge","admin","mentor","alpha")),
            ("/study/preview",None,("student","member","judge","admin","mentor","alpha")),
            ("/signals",None,("student","member","judge","mentor","research","alpha")),
            ("/signals/demo-dispatch",{},("student","member","judge","mentor","research","alpha")),
            ("/results/"+v+"/allocations",self.allocation(),("student","member","judge","admin","research","alpha")),
            ("/results/"+v+"/allocations",None,("student","member","judge","admin","research","alpha")),
            ("/students/import",upload,no_mentor),
            ("/projects",team,no_mentor),
            ("/projects/"+key+"/team",dict(duties={"member":"核对"},lead="member",revision=1),no_mentor),
            ("/dashboard",None,no_mentor),
            ("/growth",None,("mentor","judge","admin","research","alpha","beta")),
            ("/agreement",None,no_admin),
            ("/results/"+v+"/mine",None,no_student),
            ("/versions/"+v+"/feedback",dict(dimension=1,advice="核实"),no_mentor),
        ]
        self.matrix = []
        for path, payload, users in checks:
            method = "GET" if payload is None else "POST"
            for user in (None, *users):
                expected = 403 if user else 401
                with self.subTest(path=path,who=user,method=method):
                    self.call(user,path,payload,expected)
                    route = path.replace("/"+v+"/","/{version}/").replace("/"+key+"/","/{project}/")
                    self.matrix.append((method,route,user or "anonymous",expected,self.last_status))
        self.assertEqual(len(set(self.matrix)), 98)
        self.assertFalse(self.call("admin","/signals"))
        board = self.call("mentor","/workspace?role=mentor")
        self.assertNotIn("EV-D888",board["students"])
        self.assertEqual(len(board["projects"]), len(self.board["projects"])+1)
        self.assertEqual(next(p for p in board["projects"] if p["id"]==key)["team_revision"],1)
        self.assertFalse(self.call("member",self.path+"/versions?role=student")[0]["feedback"])

    def test_unaccepted_and_same_project_point_conflicts(self):
        v = self.call("mentor",self.path+"/versions?role=mentor")[0]["id"]
        path = "/results/"+v+"/allocations"
        self.call("mentor",path,self.allocation(),409)
        self.accepted(self.path)
        self.call("mentor",path,self.allocation())
        key = next(t["project_id"] for t in self.board["tasks"] if t["id"]==self.plan)
        t = self.call("mentor","/milestones",dict(project_id=key,title="另一里程碑",due=later(30),
                              point="T3",instructions="重新核对"))["id"]
        second = "/milestones/"+t
        self.submit("student",second)
        other = self.accepted(second).split("/")[-1]
        mixed = self.allocation("member")
        mixed["items"].append(self.allocation()["items"][0])
        self.call("mentor","/results/"+other+"/allocations",mixed,409)
        self.assertFalse(self.call("member","/results/"+other+"/mine"))
        self.assertEqual(len(self.call("admin","/signals")),1)

    def test_replay_after_lost_receipt(self):
        v = self.accepted(self.path).split("/")[-1]
        self.call("mentor","/results/"+v+"/allocations",self.allocation())
        with patch("apps.evaluation.transfer.outcomes.acknowledge",return_value=None):
            self.call("admin","/signals/demo-dispatch",{})
        self.assertEqual(self.call("admin","/signals")[0]["status"],"pending")
        self.assertEqual(self.call("admin","/signals/demo-dispatch",{}),{"sent":1,"retry":0})
        self.assertEqual(self.call("admin","/signals/demo-dispatch",{})["sent"],0)
        with closing(sqlite3.connect(self.directory/"platform-demo.db")) as sink:
            signals=sink.execute("select signal_class,metric,value from project_signal").fetchall()
            self.assertEqual(signals,[("doc_delivery","rubric_weighted_5",4.25)])
            self.assertEqual(sink.execute("select count(*) from mastery_state").fetchone()[0],0)
            self.assertEqual(sink.execute("select count(*) from learning_event").fetchone()[0],0)

    def test_failed_delivery_can_retry(self):
        v=self.accepted(self.path).split("/")[-1]
        self.call("mentor","/results/"+v+"/allocations",self.allocation())
        with patch("apps.evaluation.transfer.subprocess.run",side_effect=OSError()):
            self.assertEqual(self.call("admin","/signals/demo-dispatch",{})["retry"],1)
        row=self.call("admin","/signals")[0]
        self.assertEqual(row["status"],"retry")
        self.call("admin","/signals/demo-dispatch",{})
        final=self.call("admin","/signals")[0]
        self.assertEqual((final["id"],final["attempts"],final["status"]),(row["id"],2,"delivered"))

    def test_study_longitudinal_csv(self):
        v=self.accepted(self.path).split("/")[-1]
        self.call("mentor","/results/"+v+"/allocations",self.allocation())
        url="/study/exports?study_key=demo-edu03&point="
        response=self.http("research",url+"all")
        self.assertTrue(response.content.startswith(b"\xef\xbb\xbf"))
        data=response.content.decode("utf-8-sig")
        for excluded in ("student","member","EV-S","核对个人样本表","内部事项","图书馆","林老师",v):
            self.assertNotIn(excluded,data)
        rows=list(csv.reader(io.StringIO(data)))[1:]
        self.assertEqual(len(rows),6)
        self.assertEqual(len({(r[0],r[1]) for r in rows}),6)
        self.assertEqual(len(set(r[0] for r in rows)),2)
        self.assertTrue(all(len(r)==12 and r[0].startswith("R-") for r in rows))
        self.assertTrue(all(r[10]=="" for r in rows if r[11]))
        self.assertTrue(any(r[9:11]==["3.00000000","4.25000000"] for r in rows))
        self.assertTrue(any(r[11]=="未安排" for r in rows))
        self.assertEqual([r for r in rows if r[1]=="T3"],
            list(csv.reader(io.StringIO(self.http("research",url+"T3").content.decode("utf-8-sig"))))[1:])
        self.assertEqual(self.http("research",url+"T0").status_code,422)

    def test_study_conflicting_projects_leave_score_blank(self):
        v=self.accepted(self.path).split("/")[-1]
        self.call("mentor","/results/"+v+"/allocations",self.allocation())
        other="/milestones/"+next(t["id"] for t in self.board["tasks"]
                                    if t["point"]=="T3" and t["state"]=="open")
        self.submit("student",other)
        v2=self.accepted(other).split("/")[-1]
        self.call("mentor","/results/"+v2+"/allocations",self.allocation(value=4.5))
        rows=self.call("research","/study/preview?point=T3")["rows"]
        self.assertTrue(any(r[-1]=="多项目待核对" and not r[10] for r in rows))

    def attachment(self):
        b=io.BytesIO()
        meta=PngImagePlugin.PngInfo()
        meta.add_text("Author","PRIVATE-NAME")
        img=Image.new("RGB",(90,40),"white")
        img.save(b,"PNG",pnginfo=meta)
        pdf=io.BytesIO()
        img.save(pdf,"PDF",save_all=True,append_images=[img],author="PRIVATE-NAME")
        path="/milestones/"+next(t["id"] for t in self.board["tasks"] if t["state"]=="open")
        r=self.http("student",path+"/versions",data=dict(summary="测试图片",checked="true",revision=0),
            files=[("files",("private.png",b.getvalue(),"image/png")),
                   ("files",("private.pdf",pdf.getvalue(),"application/pdf"))])
        self.assertEqual(r.status_code,200,r.text)
        return path,"/versions/"+r.json()["data"]["id"]

    def test_restore_assets_results_and_receipts(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        _, version = self.attachment()
        self.call("mentor",version+"/pages",dict(position=0,page=1,masks=[[0,0,25,20]],confirmed=True))
        accepted = self.accepted(self.path).split("/")[-1]
        self.call("mentor","/results/"+accepted+"/allocations",self.allocation())
        self.assertEqual(self.call("admin","/signals/demo-dispatch",{})["sent"],1)
        snap = backup.backup(self.directory,root)
        with patch.dict(os.environ,EV_DEMO_DATABASE_URL=""):
            report = backup.drill(snap)
        self.assertEqual(report["attachments"],2)
        self.assertEqual(report["counts"]["ev_blind_page"],1)
        self.assertEqual(report["counts"]["ev_result"],1)
        copy = root/"recovered"
        backup.restore(snap,copy)
        with self.assertRaises(FileExistsError):
            backup.restore(snap,copy)
        with patch.dict(os.environ,EV_DEMO_DATABASE_URL=""), TestClient(create_app(True,data_dir=copy)) as client:
            def headers(who):
                token = client.post(BASE+"/demo/"+who,json={}).json()["data"]["token"]
                return {"Authorization":"Bearer "+token}
            for i in (0,1):
                path = version+f"/files/{i}?role=mentor"
                expected = self.http("mentor",path)
                self.assertEqual(expected.status_code,200)
                self.assertEqual(client.get(BASE+path,headers=headers("mentor")).content,expected.content)
            self.assertEqual(client.get(BASE+"/signals",headers=headers("admin")).json()["data"][0]["status"],
                             "delivered")
            replay = client.post(BASE+"/signals/demo-dispatch",json={},headers=headers("admin"))
            self.assertEqual(replay.json()["data"]["sent"],0)
        self.assertEqual(backup.verify(snap),report)

    def test_snapshot_rejects_corruption(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.attachment()
        snap = backup.backup(self.directory,root)
        attachment = next((snap/"objects").iterdir())
        content = attachment.read_bytes()
        attachment.write_bytes(bytes([content[0]^1])+content[1:])
        with self.assertRaisesRegex(ValueError,"清单"):
            backup.restore(snap,root/"recovered")
        self.assertFalse((root/"recovered").exists())
        attachment.write_bytes(content)
        (snap/"evaluation.db").write_bytes(b"broken")
        with self.assertRaisesRegex(ValueError,"数据库摘要"):
            backup.verify(snap)
        next((self.directory/"objects").iterdir()).unlink()
        with self.assertRaisesRegex(ValueError,"缺少文件"):
            backup.backup(self.directory,root)
        self.assertEqual(list(root.iterdir()),[snap])

    def test_role_conflict_after_dispatch(self):
        self.call("mentor", self.path+"/decision", self.decision)
        who, job = next((user, j) for user in ("alpha","beta","gamma")
                        for j in self.call(user, "/reviews/mine"))
        project = next(t["project_id"] for t in self.board["tasks"] if t["id"] == self.plan)
        url = "/reviews/"+job["id"]
        for role in ("student", "mentor"):
            with closing(sqlite3.connect(self.directory/"evaluation.db")) as db, db:
                db.execute("INSERT INTO ev_role_grant(id, subject, role, project_id) VALUES(?,?,?,?)",
                           ("extra-role", who, role, project))
            self.assertEqual(self.call(who, "/reviews/mine"), [])
            self.call(who, url+"/pages/1", status=403)
            self.call(who, url+"/reports", dict(kind="summary",confirmed=True), 403)
            self.call(who, url+"/scores", [dict(mark=3,reason="依据")]*5, 403)
            with closing(sqlite3.connect(self.directory/"evaluation.db")) as db, db:
                db.execute("DELETE FROM ev_role_grant WHERE id='extra-role'")
            self.assertEqual(self.call(who, "/reviews/mine"), [job])

    def test_incomplete_content_rolls_back_both_files(self):
        path = "/milestones/"+next(t["id"] for t in self.board["tasks"] if t["state"]=="open")
        img = io.BytesIO()
        Image.new("RGB",(20,20)).save(img,"JPEG")
        for filename, content, mime in [
            ("part.png", b"\x89PNG\r\n\x1a\n", "image/png"),
            ("part.pdf", b"%PDF-1.5", "application/pdf"),
            ("part.jpg", b"\xff\xd8\xff", "image/jpeg"),
            ("part.mp4", b"\x00\x00\x00\x10ftypisom0000", "video/mp4")]:
            result = self.http("student", path+"/versions",
                data=dict(summary="格式验证",checked="true",revision=0),
                files=[("files",("valid.jpg",img.getvalue(),"image/jpeg")),
                       ("files",(filename,content,mime))])
            self.assertEqual(result.status_code,415)
            self.assertFalse(list((self.directory/"objects").iterdir()))
            self.assertFalse(self.call("mentor",path+"/versions?role=mentor"))

    def test_page_metadata_mask_and_assignment_permissions(self):
        path,v=self.attachment()
        payload=dict(position=0,page=1,masks=[[0,0,25,20]],confirmed=True)
        self.call("student",v+"/pages",payload,403)
        self.call("mentor",v+"/pages",dict(payload,masks=[[0,0,91,40]]),422)
        self.call("mentor",v+"/pages",payload)
        self.call("mentor",v+"/pages",payload,409)
        self.call("mentor",path+"/decision",self.decision)
        self.call("mentor",v+"/pages",payload,409)
        jobs=[(u,j) for u in ("alpha","beta","gamma") for j in self.call(u,"/reviews/mine")]
        user,job=jobs[0]
        self.assertEqual(set(job),{"id","rubric","pages","summary"})
        url="/reviews/"+job["id"]+"/pages/1"
        self.assertEqual(self.http(jobs[1][0],url).status_code,403)
        self.assertEqual(self.http(user,v+"/files/0?role=student").status_code,403)
        result=self.http(user,url)
        self.assertEqual(result.status_code,200)
        self.assertNotIn(b"PRIVATE-NAME",result.content)
        self.assertIn(b"PRIVATE-NAME",self.http("student",v+"/files/0?role=student").content)
        copy=Image.open(io.BytesIO(result.content))
        self.assertEqual(copy.getpixel((15,10)),(21,38,52))
        self.assertEqual(copy.getpixel((25,20)),(255,255,255))
        self.call(user,"/reviews/"+job["id"]+"/reports",dict(kind="page",confirmed=True))
        self.assertFalse(self.call(jobs[1][0],"/reviews/mine"))
        self.assertEqual(self.http(user,url).status_code,409)
        self.submit("student",path,1)
        history=self.call("mentor",path+"/versions?role=mentor")
        self.assertEqual(history[1]["decision"]["decision"],"privacy")
        self.assertEqual(self.call("mentor","/versions/"+history[0]["id"]+"/pages"),[])

    def test_pdf_selection_and_withdraw(self):
        _,v=self.attachment()
        preview=self.http("mentor",v+"/preview/1/2")
        self.assertEqual(preview.headers["X-Page-Count"],"2")
        self.assertNotIn(b"PRIVATE-NAME",preview.content)
        self.assertEqual(self.http("mentor",v+"/preview/1/3").status_code,422)
        page=self.call("mentor",v+"/pages",dict(position=1,page=2,masks=[],confirmed=True))
        self.call("mentor",v+"/pages/"+page["id"]+"/withdraw",{})
        self.assertFalse(self.call("mentor",v+"/pages"))


class PlatformReceiver(unittest.TestCase):
    def test_unmapped_student_or_missing_membership(self):
        with tempfile.TemporaryDirectory() as tmp:
            db=Database("sqlite:///"+(Path(tmp)/"test-platform.db").as_posix())
            with closing(db), patch("packages.adapters.evaluation.get_db",return_value=db):
                db.migrate(verbose=False)
                adapter=EvaluationAdapter([dict(id="sample", project_code="P01", student_sid="EV-S01",
                    value=4.25, occurred_at="2026-12-17T06:00:00+00:00")])
                self.assertFalse(adapter.collect(since="2026-12-17T07:00:00+00:00"))
                db.execute("INSERT INTO project(code,name,ptype) VALUES('P01','Test','demo')")
                self.assertEqual(verified_persist(adapter),[])
                db.execute("INSERT INTO student(sid,name) VALUES('EV-S01','Test')")
                self.assertEqual(verified_persist(adapter),[])
                self.assertEqual(db.scalar("SELECT COUNT(*) FROM project_signal"),0)


class Agreement(unittest.TestCase):
    def test_gap_summary(self):
        rows = {"x":{"a":100,"b":150}, "y":{"a":351,"b":300}, "z":{"a":150,"b":None}}
        result = summarize(rows, 50)
        self.assertEqual((result["complete"],result["above"],result["max_gap"]), (2,1,0.51))
        self.assertAlmostEqual(result["mean_gap"], 0.505)
        self.assertIsNone(result["icc"])
        self.assertEqual(summarize(rows, 51)["above"], 0)
        self.assertIsNone(summarize({})["mean_gap"])

    def test_aligned_raters(self):
        rows = {"x":{"a":100,"b":200},"y":{"b":200,"a":200},
                "z":{"a":300,"b":400},"w":{"b":400,"a":500}}
        self.assertAlmostEqual(summarize(rows)["icc"],40/49)
        rows["w"]={"a":500,"c":400}
        self.assertIsNone(summarize(rows)["icc"])

    def test_missing_or_undefined(self):
        self.assertIsNone(icc_absolute([[100,100],[100,100]]))
        self.assertIsNone(icc_absolute([[100,100],[100,None]]))
        self.assertEqual(icc_absolute([[100,100],[200,200]]),1)
