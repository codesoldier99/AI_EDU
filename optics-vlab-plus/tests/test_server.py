"""后端单测：python3 -m unittest tests/test_server.py
覆盖：会话、只追加事件、并发闸门排队、静态文件越权、AI 带教不泄露答案、实验空间回传（假平台）。"""
import io
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
import app as vlab  # noqa: E402
from ilabx import IlabX  # noqa: E402
from tutor import Tutor  # noqa: E402


class FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeIlab:
    """假的实验空间：记录收到的请求"""

    def __init__(self):
        self.calls = []

    def __call__(self, req, timeout=None):
        url = req.full_url if hasattr(req, "full_url") else req
        self.calls.append((url, getattr(req, "data", None)))
        if "/token" in url:
            return FakeResp(json.dumps({"code": 0, "access_token": "AT-1", "un": "stu001", "dis": "张同学"}).encode())
        return FakeResp(json.dumps({"code": 0}).encode())


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.fake = FakeIlab()
        cfg = vlab.load_config(None)
        cfg.update({"db": str(Path(self.tmp.name) / "t.db"), "max_concurrent": 3, "admin_token": "adm"})
        ilab = IlabX({"enabled": True, "appid": "app", "secret": "sec"}, opener=self.fake)
        self.app = vlab.App(cfg, ilab=ilab, tutor=Tutor({}))
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), vlab.make_handler(self.app))
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def post(self, path, body):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    def test_static_and_headers(self):
        code, body, h = self.get("/")
        self.assertEqual(code, 200)
        self.assertIn("精密光学元件".encode(), body)
        self.assertEqual(h["X-Content-Type-Options"], "nosniff")
        self.assertIn("frame-ancestors", h["Content-Security-Policy"])

    def test_path_traversal_blocked(self):
        for p in ("/../server/app.py", "/%2e%2e/server/app.py", "/../../etc/passwd"):
            code, _, _ = self.get(p)
            self.assertIn(code, (403, 404), p)

    def test_session_event_append_only(self):
        code, s = self.post("/api/session", {"name": "小王"})
        self.assertEqual(code, 200)
        sid = s["sid"]
        self.assertEqual(self.post("/api/event", {"sid": sid, "type": "step_done", "payload": {"id": 1}})[0], 200)
        self.assertEqual(self.post("/api/event", {"sid": sid, "type": "BAD TYPE"})[0], 400)
        self.assertEqual(self.post("/api/event", {"sid": "nonexistent123", "type": "x_y"})[0], 404)
        db = sqlite3.connect(self.app.cfg["db"])
        with self.assertRaises(sqlite3.DatabaseError):
            db.execute("UPDATE event SET type='hack'")
        with self.assertRaises(sqlite3.DatabaseError):
            db.execute("DELETE FROM event")

    def test_concurrency_gate_queues(self):
        for _ in range(3):
            self.assertEqual(self.post("/api/session", {})[0], 200)
        code, body = self.post("/api/session", {})
        self.assertEqual(code, 503)
        self.assertTrue(body["queued"])
        self.assertEqual(body["position"], 1)

    def test_ai_offline_explains_draws_and_links(self):
        _, s = self.post("/api/session", {})
        ctx = {"step": 6, "title": "选择物镜 NA，核算横向分辨率", "task": "t"}
        code, r = self.post("/api/ai", {"sid": s["sid"], "kind": "chat", "question": "NA 越大分辨率为什么越好？", "context": ctx})
        self.assertEqual(code, 200)
        self.assertEqual(r["mode"], "offline")
        self.assertIn("0.61", r["answer"])           # 离线也真讲解，不只是追问
        self.assertTrue(all(x["url"].startswith("https://") for x in r["resources"]))
        for kind in ("image", "animate"):
            code, r = self.post("/api/ai", {"sid": s["sid"], "kind": kind, "question": "", "context": ctx})
            self.assertEqual(code, 200)
            self.assertTrue(r["svg"].startswith("<svg"))
        code, r = self.post("/api/ai", {"sid": s["sid"], "kind": "explain", "context": {"step": 14, "title": "执行扫描"}})
        self.assertIn("暗场", r["answer"])
        self.assertEqual(self.post("/api/ai", {"sid": s["sid"], "kind": "rm -rf"})[0], 400)
        self.assertEqual(self.post("/api/tutor", {"sid": s["sid"], "step": 6, "question": "景深是什么"})[0], 200)  # 旧接口兼容

    def test_ai_llm_svg_sanitized(self):
        evil = '<svg viewBox="0 0 640 360" onload="alert(1)"><script>alert(2)</script><a href="javascript:x"><rect/></a><circle r="3"/></svg>'
        t = Tutor({"base_url": "http://x", "api_key": "k"}, opener=lambda req, timeout=None: FakeResp(json.dumps({"choices": [{"message": {"content": "好的\n" + evil}}]}).encode()))
        r = t.ask("image", "画 NA", {"step": 6})
        self.assertEqual(r["mode"], "llm")
        for bad in ("onload", "<script", "javascript:", "<a "):
            self.assertNotIn(bad, r["svg"])
        self.assertIn("<circle", r["svg"])
        self.assertIn("xmlns=", r["svg"])

    def test_ai_llm_failure_falls_back(self):
        def boom(req, timeout=None):
            raise OSError("down")
        r = Tutor({"base_url": "http://x", "api_key": "k"}, opener=boom).ask("chat", "暗场为什么缺陷是亮的", {})
        self.assertEqual(r["mode"], "offline")
        self.assertIn("散射", r["answer"])

    def test_ilab_ticket_and_upload(self):
        code, s = self.post("/api/session", {"ticket": "TK123"})
        self.assertEqual(code, 200)
        self.assertEqual(s["user"]["name"], "张同学")
        self.assertIn("signature=", self.fake.calls[0][0])
        per = [{"id": i, "title": f"步{i}", "points": 4, "score": 3} for i in range(1, 27)]
        code, r = self.post("/api/report", {"sid": s["sid"], "score": 78, "per": per, "meta": [{"id": i, "minutes": 10} for i in range(1, 27)], "html": "<p>r</p>", "startedAt": 1, "endedAt": 600001})
        self.assertEqual(code, 200)
        self.assertEqual(r["ilab"], "实验空间已接收")
        uploaded = json.loads(self.fake.calls[1][1])
        self.assertEqual(len(uploaded["steps"]), 26)
        self.assertEqual(uploaded["score"], 78)
        self.assertEqual(uploaded["timeUsed"], 600)

    def test_replay_requires_admin(self):
        _, s = self.post("/api/session", {})
        self.assertEqual(self.get(f"/api/replay?sid={s['sid']}")[0], 403)
        code, body, _ = self.get(f"/api/replay?sid={s['sid']}&token=adm")
        self.assertEqual(code, 200)


if __name__ == "__main__":
    unittest.main()
