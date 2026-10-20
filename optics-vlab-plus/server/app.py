"""虚拟仿真实验后端：Python 标准库 HTTP 服务 + SQLite。零第三方依赖。

职责只有四件：发会话（含实验空间 ticket 换 token、并发闸门排队）、收事件（只追加）、
代理 AI 问答（密钥不下发浏览器）、收报告并回传实验空间。仿真计算全部在浏览器端完成。

运行：python3 server/app.py --config config.json   （默认 0.0.0.0:8910）
"""
import argparse
import json
import mimetypes
import os
import re
import secrets
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ilabx import IlabX  # noqa: E402
from store import Store  # noqa: E402
from tutor import Tutor  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
MAX_BODY = 2 * 1024 * 1024
SID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
EVENT_TYPE_RE = re.compile(r"^[a-z_]{2,32}$")

DEFAULT_CONFIG = {
    "host": "0.0.0.0",
    "port": 8910,
    "db": str(ROOT / "var" / "vlab.db"),
    "max_concurrent": 200,        # 并发闸门：超过即排队
    "active_window_s": 900,       # 15 分钟内有活动视为在线
    "ilab": {},
    "llm": {},
    "admin_token": "",
    "rate_per_min": 600,          # 每 IP 每分钟请求上限（Nginx 后取 X-Real-IP）
}

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")


def load_config(path=None):
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    if path and Path(path).exists():
        cfg.update(json.loads(Path(path).read_text(encoding="utf-8")))
    # 环境变量覆盖（密钥不写进文件时使用）
    if os.environ.get("VLAB_LLM_KEY"):
        cfg.setdefault("llm", {})["api_key"] = os.environ["VLAB_LLM_KEY"]
    if os.environ.get("VLAB_ILAB_SECRET"):
        cfg.setdefault("ilab", {})["secret"] = os.environ["VLAB_ILAB_SECRET"]
    return cfg


class App:
    def __init__(self, cfg, ilab=None, tutor=None):
        self.cfg = cfg
        Path(cfg["db"]).parent.mkdir(parents=True, exist_ok=True)
        self.store = Store(cfg["db"])
        self.ilab = ilab or IlabX(cfg.get("ilab"))
        self.tutor = tutor or Tutor(cfg.get("llm"))
        self._gate = threading.Lock()
        self._rate = {}

    # ---- 限流：每 IP 每分钟 rate_per_min 次请求 ----
    def allow(self, ip):
        now = int(time.time() // 60)
        with self._gate:
            k = (ip, now)
            self._rate[k] = self._rate.get(k, 0) + 1
            if len(self._rate) > 20000:
                self._rate = {kk: v for kk, v in self._rate.items() if kk[1] == now}
            return self._rate[k] <= self.cfg.get("rate_per_min", 600)

    # ---- API ----
    def api_session(self, body):
        with self._gate:
            active = self.store.active_sessions(self.cfg["active_window_s"])
            if active >= self.cfg["max_concurrent"]:
                return 503, {"error": "busy", "queued": True, "position": active - self.cfg["max_concurrent"] + 1}
            sid = secrets.token_urlsafe(12)
            user = {"name": "访客"}
            token = None
            ticket = body.get("ticket")
            if ticket and self.ilab.enabled:
                try:
                    info = self.ilab.exchange_ticket(str(ticket)[:256])
                    token = info["access_token"]
                    user = {"name": info.get("display_name") or info.get("username"), "username": info.get("username"), "source": "ilab-x"}
                except Exception as e:  # 换取失败仍允许访客体验，但不回传
                    user = {"name": "访客", "ilab_error": str(e)[:200]}
            elif body.get("name"):
                user = {"name": str(body["name"])[:40]}
            self.store.create_session(sid, user, token)
        return 200, {"sid": sid, "user": {"name": user.get("name")}}

    def api_event(self, body):
        sid, etype = str(body.get("sid", "")), str(body.get("type", ""))
        if not SID_RE.match(sid) or not EVENT_TYPE_RE.match(etype):
            return 400, {"error": "bad request"}
        if not self.store.touch(sid):
            return 404, {"error": "unknown session"}
        self.store.append_event(sid, etype, body.get("payload") or {}, str(body.get("at", ""))[:40])
        return 200, {"ok": True}

    def api_ai(self, body):
        """AI 问答：讲解 / 问答 / 示意图 / 动画 / 学习资源。只留痕，不进成绩。"""
        sid = str(body.get("sid", ""))
        if not SID_RE.match(sid) or not self.store.touch(sid):
            return 404, {"error": "unknown session"}
        kind = str(body.get("kind") or "chat")
        if kind not in ("chat", "explain", "image", "animate", "resources"):
            return 400, {"error": "bad kind"}
        q = str(body.get("question", ""))[:800]
        c = body.get("context") or {}
        ctx = {"step": int(c.get("step") or 0) if str(c.get("step") or "0").isdigit() else 0, "title": str(c.get("title", ""))[:80],
               "task": str(c.get("task", ""))[:600], "extra": str(c.get("extra", ""))[:1200], "lang": "en" if c.get("lang") == "en" else "zh"}
        hist = [{"role": str(h.get("role")), "content": str(h.get("content", ""))[:1200]} for h in (body.get("history") or [])[-6:] if isinstance(h, dict)]
        r = self.tutor.ask(kind, q, ctx, hist)
        self.store.append_event(sid, "ai_ask", {"step": ctx["step"], "page": str(c.get("page", ""))[:20], "kind": kind, "q": q,
                                                "mode": r["mode"], "a": str(r.get("answer", ""))[:600], "svg": bool(r.get("svg"))})
        return 200, r

    def api_tutor(self, body):
        """旧版接口（缓存里的旧页面还会调）：转成问答"""
        return self.api_ai({"sid": body.get("sid"), "kind": "chat", "question": body.get("question"),
                            "context": {"step": body.get("step"), "title": body.get("title"), "task": body.get("task")}})

    def api_report(self, body):
        sid = str(body.get("sid", ""))
        sess = self.store.get_session(sid) if SID_RE.match(sid) else None
        if not sess:
            return 404, {"error": "unknown session"}
        score = float(body.get("score") or 0)
        html = str(body.get("html", ""))[:400000]
        status, label = None, None
        if sess.get("ilab_token") and self.ilab.enabled:
            try:
                meta = {int(m["id"]): m for m in (body.get("meta") or []) if "id" in m}
                payload = self.ilab.build_result(sess["user"].get("username"), score, body.get("per") or [],
                                                 body.get("startedAt") or time.time() * 1000, body.get("endedAt") or time.time() * 1000, meta)
                r1 = self.ilab.upload_result(sess["ilab_token"], payload)
                r2 = self.ilab.upload_report(sess["ilab_token"], sess["user"].get("username"), html)
                status = json.dumps({"result": r1, "report": r2}, ensure_ascii=False)[:2000]
                label = "实验空间已接收"
            except Exception as e:
                status = f"error: {e}"[:500]
                label = None
        self.store.save_report(sid, score, {k: body.get(k) for k in ("per", "dims", "rec", "hints", "startedAt", "endedAt")}, html, status)
        self.store.append_event(sid, "report", {"score": score, "ilab": bool(label)})
        return 200, {"ok": True, "ilab": label}

    def api_health(self, _body=None):
        return 200, {"ok": True, "ilab": self.ilab.enabled, "llm": self.tutor.enabled,
                     "active": self.store.active_sessions(self.cfg["active_window_s"]), "max": self.cfg["max_concurrent"]}

    def api_replay(self, query):
        """管理员：按会话导出事件流（复算、审计用）"""
        if not self.cfg.get("admin_token") or query.get("token") != self.cfg["admin_token"]:
            return 403, {"error": "forbidden"}
        sid = query.get("sid", "")
        return 200, {"session": self.store.get_session(sid), "events": self.store.events(sid), "stats": self.store.stats()}


def make_handler(app):
    routes_post = {"/api/session": app.api_session, "/api/event": app.api_event, "/api/tutor": app.api_tutor, "/api/ai": app.api_ai, "/api/report": app.api_report}

    class Handler(BaseHTTPRequestHandler):
        server_version = "vlab"
        sys_version = ""

        def log_message(self, fmt, *args):  # 精简访问日志
            if os.environ.get("VLAB_ACCESS_LOG"):
                super().log_message(fmt, *args)

        def _headers(self, ctype, length):
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self' https://www.ilab-x.com")

        def _json(self, code, obj):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self._headers("application/json; charset=utf-8", len(data))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _ip(self):
            return self.headers.get("X-Real-IP") or self.client_address[0]

        def do_POST(self):
            if not app.allow(self._ip()):
                return self._json(429, {"error": "too many requests"})
            path = self.path.split("?", 1)[0]
            fn = routes_post.get(path)
            if not fn:
                return self._json(404, {"error": "not found"})
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_BODY:
                return self._json(413, {"error": "too large"})
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError
            except ValueError:
                return self._json(400, {"error": "bad json"})
            try:
                code, obj = fn(body)
            except Exception as e:  # 不把内部异常细节暴露给客户端
                sys.stderr.write(f"[vlab] {path} error: {e!r}\n")
                code, obj = 500, {"error": "server error"}
            self._json(code, obj)

        def do_GET(self):
            if not app.allow(self._ip()):
                return self._json(429, {"error": "too many requests"})
            path, _, qs = self.path.partition("?")
            if path == "/api/health":
                return self._json(*app.api_health())
            if path == "/api/replay":
                from urllib.parse import parse_qs
                q = {k: v[0] for k, v in parse_qs(qs).items()}
                return self._json(*app.api_replay(q))
            if path.startswith("/api/"):
                return self._json(404, {"error": "not found"})
            self._static(path)

        def do_HEAD(self):
            self.do_GET()

        def _static(self, path):
            rel = path.lstrip("/") or "index.html"
            target = (WEB / rel).resolve()
            if WEB.resolve() not in target.parents and target != WEB.resolve():
                return self._json(403, {"error": "forbidden"})
            if target.is_dir():
                target = target / "index.html"
            if not target.is_file():
                return self._json(404, {"error": "not found"})
            data = target.read_bytes()
            ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype.endswith("javascript"):
                ctype += "; charset=utf-8"
            self.send_response(200)
            self._headers(ctype, len(data))
            self.send_header("Cache-Control", "no-cache" if target.suffix == ".html" else "public, max-age=3600")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

    return Handler


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "config.json"))
    ap.add_argument("--port", type=int)
    args = ap.parse_args()
    cfg = load_config(args.config)
    if args.port:
        cfg["port"] = args.port
    app = App(cfg)
    ThreadingHTTPServer.request_queue_size = 256  # 突发连接排队，避免课堂集中开课时被拒
    srv = ThreadingHTTPServer((cfg["host"], cfg["port"]), make_handler(app))
    srv.daemon_threads = True
    print(f"[vlab] http://{cfg['host']}:{cfg['port']}  ilab={app.ilab.enabled} llm={app.tutor.enabled} db={cfg['db']}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
