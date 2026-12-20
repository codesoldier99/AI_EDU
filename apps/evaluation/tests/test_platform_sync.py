"""仅在两个临时数据库和临时 RSA 密钥上执行正式模式联调。"""
from contextlib import closing
import json
import os
import subprocess
import sys
import time
import unittest

import jwt
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from apps.evaluation.api import create_app
from apps.evaluation.platform_sync import run
from apps.evaluation.tests.bench_env import PG_BIN, database
from apps.evaluation.tests.test_release import API, ROOT, ReleaseFixture
from packages.core.db import Database
from packages.evaluation import rules
from packages.evaluation.repository import RuleError, Store
from packages.evaluation.schema_v2 import assignments, audit, grants, projects
from packages.evaluation.schema_v4 import outbox


class PlatformSync(ReleaseFixture):
    def setUp(self):
        super().setUp()
        self.mapping = self.tmp/"map.json"
        self.mapping.write_text('{"learner":"001"}', encoding="utf8")
        platform = self.tmp/"platform.db"
        os.environ.update(EV_STUDENT_MAP_FILE=str(self.mapping), EV_PLATFORM_SQLITE=str(platform))
        self.sink = self.enterContext(closing(Database("sqlite:///"+platform.as_posix())))
        self.sink.migrate(verbose=False)
        self.sink.execute("INSERT INTO project(id,code,name,ptype) VALUES(1,'P01','Test','lab')")
        for i in (1,2):
            self.sink.execute("INSERT INTO student(id,sid,name) VALUES(?,?,?)", (i,f"{i:03}","Example"))
            self.sink.execute("INSERT INTO project_member(project_id,student_id) VALUES(1,?)",(i,))
        self.admin = self.token("operator")
        self.start_source()

    def start_source(self):
        app = create_app(False, data_dir=self.tmp)
        self.client = self.enterContext(TestClient(app))
        self.engine = app.state.engine
        self.issue("P01", "operator")

    def token(self, who):
        now = int(time.time())
        return jwt.encode(dict(iss="test",aud="aiedu",sub=who,iat=now,exp=now+300),
                          self.private,algorithm="RS256")

    def issue(self, code, admin):
        with self.engine.begin() as db:
            teacher = Store(db, "tutor")
            members = [dict(subject="learner",label="Example",lead=True,duty="Test")]
            key = teacher.add(projects,dict(title="Lab",code="LOCAL-"+code,source_code=code,
                              team="Lab",members=members,representative="learner"))
            for who,role in [(admin,"admin"),("tutor","mentor"),("learner","student"),
                             ("r1","reviewer"),("r2","reviewer")]:
                teacher.add(grants,dict(subject=who,project_id=key,role=role))
            plan = rules.publish(teacher,key,"预约冲突处理（模拟）","T3","2030-01-01T00:00:00+00:00","test")
            v = rules.submit(Store(db,"learner"),plan,0,"summary","",[],"")
            rules.decide(teacher,plan,1,"dispatch","")
            for job, who in db.execute(select(assignments.c.id,assignments.c.reviewer)
                                       .where(assignments.c.version_id==v)).all():
                rules.score(Store(db,who),job,[dict(mark=4,reason="example")]*5)
            rules.decide(teacher,plan,1,"accept","internal")
        payload = dict(confirmed=True,rule="internal",items=[dict(member_key="learner",value=4.25,
                       personal_feedback=dict(strength="private",next_step="private"))])
        r = self.client.post(API+"/results/"+v+"/allocations", json=payload,
                             headers={"Authorization":"Bearer "+self.token("tutor")})
        self.assertEqual(r.status_code,200)

    def command(self, fingerprint=None, expected=0):
        args = [sys.executable,"-m","apps.evaluation.platform_sync"]
        if fingerprint:
            args.extend(["--commit",fingerprint])
        p = subprocess.run(args, cwd=ROOT.parents[1], input=self.admin, capture_output=True,
                           encoding="utf8", timeout=35, env=dict(os.environ,PYTHONIOENCODING="utf-8"))
        self.assertEqual(p.returncode,expected,p.stderr)
        for secret in (self.admin,"learner","internal","private","Example"):
            self.assertNotIn(secret,p.stdout+p.stderr)
        return json.loads(p.stdout) if p.stdout else {}

    def queue(self):
        response = self.client.get(API+"/signals",headers={"Authorization":"Bearer "+self.admin})
        self.assertEqual(response.status_code,200)
        return response.json()["data"]

    def test_pilot_preflight_checks_only_admin_projects(self):
        self.issue("P02", "other")
        self.sink.execute("""
            INSERT INTO project_task(project_id,code,name,milestone) VALUES(1,'T-1','验收任务',1)
        """)
        for code, title in ((" x"*42, "超过接口限长"), (" T-2 ", "不能精确匹配"), ("T-3", "题"*270)):
            self.sink.execute("INSERT INTO project_task(project_id,code,name) VALUES(1,?,?)",
                              (code, title))
        path = API+"/pilot/preflight"
        self.assertEqual(self.client.get(path).status_code, 401)
        mentor = {"Authorization": "Bearer "+self.token("tutor")}
        self.assertEqual(self.client.get(path, headers=mentor).status_code, 403)
        headers = {"Authorization": "Bearer "+self.admin}
        with self.engine.begin() as db:
            project = db.scalar(select(projects.c.id).where(projects.c.code == "LOCAL-P01"))
            db.execute(grants.insert(), [
                dict(project_id=project, role="reviewer", subject="r3"),
                dict(project_id=project, role="reviewer", subject="tutor"),
                dict(project_id=project, role="reviewer", subject="learner"),
            ])
            before = db.scalar(select(func.count()).select_from(audit))
        response = self.client.get(path, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"], {
            "snapshot_available": True, "mapping_available": True,
            "projects": [{
                "code": "LOCAL-P01", "source": "P01", "students": 1, "mentors": 1,
                "reviewers": 3, "tasks": 1, "unmapped": 0, "outside": 0, "issues": [],
            }],
        })
        with self.engine.connect() as db:
            self.assertEqual(db.scalar(select(func.count()).select_from(audit)), before)
        self.assertEqual(self.sink.scalar("SELECT count(*) FROM project_signal"), 0)
        self.assertEqual(self.queue()[0]["attempts"], 0)

    def test_pilot_preflight_reports_missing_data_and_mapping_errors(self):
        path = API+"/pilot/preflight"
        headers = {"Authorization": "Bearer "+self.admin}

        def preflight():
            response = self.client.get(path, headers=headers)
            self.assertEqual(response.status_code, 200)
            report = response.json()["data"]
            return report, report["projects"][0]

        self.mapping.write_text("{}", encoding="utf8")
        report, project = preflight()
        self.assertTrue(report["snapshot_available"])
        self.assertEqual(project["unmapped"], 1)
        self.assertEqual(project["outside"], 0)
        self.assertEqual(project["issues"], [
            "no_third_reviewer", "unmapped_students", "no_source_tasks",
        ])

        self.mapping.write_text('{"learner":"003"}', encoding="utf8")
        _, project = preflight()
        self.assertEqual(project["outside"], 1)
        self.assertIn("students_outside_source", project["issues"])

        with self.engine.begin() as db:
            db.execute(update(projects).values(representative="other"))
        os.environ.pop("EV_PLATFORM_SQLITE")
        self.mapping.write_text('{"learner":"001","other":"001"}', encoding="utf8")
        report, project = preflight()
        self.assertFalse(report["snapshot_available"])
        self.assertFalse(report["mapping_available"])
        self.assertIsNone(project["tasks"])
        self.assertIsNone(project["unmapped"])
        self.assertIsNone(project["outside"])
        self.assertIn("invalid_representative", project["issues"])

    def test_authorized_task_catalog_and_publish(self):
        self.sink.execute("INSERT INTO project(id,code,name,ptype) VALUES(2,'P02','Other','lab')")
        for i in (1,2):
            self.sink.execute("INSERT INTO project_task(project_id,code,name,milestone) VALUES(?,?,?,1)",
                              (i,f"T-{i}","验收任务"))
        headers={"Authorization":"Bearer "+self.token("tutor")}
        def workspace():
            return self.client.get(API+"/workspace?role=mentor",headers=headers).json()["data"]
        board=workspace()
        self.assertEqual([p["code"] for p in board["catalog"]],["P01"])
        self.assertEqual(board["catalog"][0]["tasks"][0]["code"],"T-1")
        payload=dict(project_id=board["projects"][0]["id"],title="任务",point="T4",
                     due="2099-01-01T00:00:00Z",instructions="提交报告")
        def publish(code):
            return self.client.post(API+"/milestones",headers=headers,json=dict(payload,task_code=code))
        self.assertEqual(publish("T-2").status_code,422)
        self.assertEqual(publish("T-1").status_code,200)
        self.assertIn("T-1 · 验收任务",[t["source_task"] for t in workspace()["tasks"]])
        self.sink.execute("DELETE FROM project_task WHERE code='T-1'")
        self.assertEqual(publish("T-1").status_code,422)
        os.environ.pop("EV_PLATFORM_SQLITE")
        self.assertEqual(len(workspace()["tasks"]),2)
        self.assertEqual(publish("T-1").status_code,503)

    def test_signed_transfer_and_project_scope(self):
        self.issue("P02","other")
        board = self.client.get(API+"/workspace?role=mentor",
            headers={"Authorization":"Bearer "+self.token("tutor")}).json()["data"]
        profiles = {p["source_code"]:p["members"][0]["profile"] for p in board["projects"]}
        self.assertEqual(profiles["P01"]["sid"],"001")
        self.assertIsNone(profiles["P02"])
        for token, status in [(self.token("tutor"),403),("invalid",401)]:
            with self.assertRaises(RuleError) as ctx:
                run(token)
            self.assertEqual(ctx.exception.status,status)
        preview = self.command()
        self.assertEqual((preview["batch"],preview["eligible"]),(1,1))
        self.assertEqual(self.queue()[0]["attempts"],0)
        self.assertEqual(self.sink.scalar("SELECT count(*) FROM project_signal"),0)
        self.assertEqual(self.command(preview["fingerprint"])["sent"],1)
        self.assertEqual(self.queue()[0]["status"],"delivered")
        self.assertEqual(self.queue()[0]["project_code"],"P01")
        self.assertEqual(run(self.admin)["batch"],0)
        self.assertEqual(run(self.token("other"))["batch"],1)
        self.assertEqual(self.sink.query("SELECT student_id,signal_class,metric,value FROM project_signal"),
                         [dict(student_id=1,signal_class="doc_delivery",metric="rubric_weighted_5",value=4.25)])
        for table in ("learning_event","mastery_state"):
            self.assertEqual(self.sink.scalar("SELECT count(*) FROM "+table),0)

    @unittest.skipUnless((PG_BIN/"pg_ctl.exe").exists(), "未安装本地临时 PostgreSQL 测试组件")
    def test_postgres_source_and_secret_file(self):
        url = self.enterContext(database(self.tmp,"postgres"))
        os.environ["EV_DATABASE_URL"] = url
        self.start_source()
        secret = self.tmp/"postgres-url"
        secret.write_text(os.environ.pop("EV_DATABASE_URL"), encoding="utf8")
        os.environ["EV_DATABASE_URL_FILE"] = str(secret)
        preview = self.command()
        self.assertEqual(preview["eligible"],1)
        report = self.command(preview["fingerprint"])
        self.assertEqual((report["sent"],report["retry"]),(1,0))
        self.assertEqual(self.queue()[0]["status"],"delivered")
        self.assertEqual(self.sink.scalar("SELECT count(*) FROM project_signal"),1)

    def test_mapping_and_membership_rechecked(self):
        preview = run(self.admin)
        self.sink.execute("DELETE FROM project_member WHERE student_id=1")
        self.assertEqual(run(self.admin)["not_member"],1)
        self.command(preview["fingerprint"],1)
        self.assertEqual(self.queue()[0]["attempts"],0)
        for data in ('{"learner":"001","other":"001"}','{"learner":"001","learner":"002"}'):
            self.mapping.write_text(data,encoding="utf8")
            with self.assertRaises(ValueError):
                run(self.admin)
        self.mapping.write_text("{}",encoding="utf8")
        missing = run(self.admin)
        self.assertEqual(missing["unmapped"],1)
        self.assertEqual(self.command(missing["fingerprint"],2)["retry"],1)
        self.assertEqual(self.queue()[0]["status"],"retry")
        self.assertEqual(self.sink.scalar("SELECT count(*) FROM project_signal"),0)

    def test_preflight_is_read_only_and_scoped(self):
        def check(who):
            headers = {"Authorization":"Bearer "+self.token(who)} if who else {}
            return self.client.get(API+"/signals/preflight",headers=headers)
        self.assertEqual(check(None).status_code,401)
        for who in ("tutor","learner","r1"):
            self.assertEqual(check(who).status_code,403)
        self.assertEqual(check("operator").json()["data"],
                         dict(batch=1,eligible=1,unmapped=0,not_member=0,conflict=0,replay=0))
        self.mapping.write_text("{}",encoding="utf8")
        self.assertEqual(check("operator").json()["data"]["unmapped"],1)
        self.mapping.unlink()
        err = check("operator")
        self.assertEqual(err.status_code,503)
        self.assertNotIn(str(self.tmp),err.text)
        self.assertEqual(self.queue()[0]["attempts"],0)
        self.assertEqual(self.sink.scalar("SELECT count(*) FROM project_signal"),0)

    def test_reconciliation_after_lost_ack(self):
        self.command(run(self.admin)["fingerprint"])
        # 模拟接收端已提交，评价库回执事务未完成。
        with self.engine.begin() as db:
            db.execute(update(outbox).values(status="pending",attempts=0,delivered_at=None,last_attempt=None))
        self.mapping.write_text('{"learner":"002"}',encoding="utf8")
        conflict = run(self.admin)
        self.assertEqual((conflict["eligible"],conflict["conflict"]),(0,1))
        self.command(conflict["fingerprint"],2)
        self.mapping.write_text('{"learner":"001"}',encoding="utf8")
        replay = run(self.admin)
        self.assertEqual(replay["replay"],1)
        self.assertEqual(self.command(replay["fingerprint"])["sent"],1)
        self.assertEqual(self.sink.query("SELECT student_id FROM project_signal"),[{"student_id":1}])

    def test_source_isolation(self):
        with self.engine.begin() as db:
            db.exec_driver_sql("CREATE TABLE ev_demo_student (sid TEXT PRIMARY KEY)")
        with self.assertRaisesRegex(ValueError,"demo source"):
            run(self.admin)
        os.environ["EV_PLATFORM_SQLITE"] = str(self.tmp/"db")
        with self.assertRaisesRegex(ValueError,"separate"):
            run(self.admin)
