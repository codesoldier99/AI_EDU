"""国家虚拟仿真实验教学课程共享平台（实验空间，ilab-x.com）对接适配器。

流程：实验空间带 ?ticket=... 跳转到本实验 → 后端用 ticket 换 access_token 与用户信息 →
实验结束后回传实验结果数据（含逐步得分）与实验报告。

⚠ 端点路径、签名算法与字段名必须按《"人工智能+"虚拟仿真实验教学项目技术接口规范（2026 版）》
  （实验空间首页登录后可查）逐项核对。这里全部做成配置项（config.json 的 "ilab" 段），
  核对后只改配置，不改代码；签名算法如与内置不同，在 SIGNERS 里加一个函数即可。
  测试平台联调通过前，请勿在申报书中声称"已完成接口联通"。
"""
import hashlib
import json
import urllib.parse
import urllib.request

SIGNERS = {
    # signature = MD5(ticket + appid + secret)，大写十六进制
    "md5_upper": lambda ticket, appid, secret: hashlib.md5(f"{ticket}{appid}{secret}".encode()).hexdigest().upper(),
    "sha256_upper": lambda ticket, appid, secret: hashlib.sha256(f"{ticket}{appid}{secret}".encode()).hexdigest().upper(),
}

DEFAULTS = {
    "enabled": False,
    "base_url": "https://www.ilab-x.com",
    "token_path": "/open/api/v2/token",
    "upload_path": "/open/api/v2/data_upload",
    "report_path": "/open/api/v2/report_upload",
    "appid": "",
    "secret": "",
    "signer": "md5_upper",
    "experiment_title": "面向人工智能产业链的精密光学元件表面瑕疵智能检测与三维形貌测量虚拟仿真实验",
    "timeout_s": 10,
}


class IlabX:
    def __init__(self, cfg=None, opener=None):
        self.cfg = {**DEFAULTS, **(cfg or {})}
        self._open = opener or urllib.request.urlopen

    @property
    def enabled(self):
        return bool(self.cfg["enabled"] and self.cfg["appid"] and self.cfg["secret"])

    def _url(self, path, query):
        return self.cfg["base_url"].rstrip("/") + path + "?" + urllib.parse.urlencode(query)

    def _call(self, req):
        with self._open(req, timeout=self.cfg["timeout_s"]) as r:
            return json.loads(r.read().decode("utf-8"))

    def exchange_ticket(self, ticket):
        """ticket → {access_token, username, display_name}；失败抛异常"""
        sign = SIGNERS[self.cfg["signer"]](ticket, self.cfg["appid"], self.cfg["secret"])
        url = self._url(self.cfg["token_path"], {"ticket": ticket, "appid": self.cfg["appid"], "signature": sign})
        j = self._call(urllib.request.Request(url, method="GET"))
        if str(j.get("code", 0)) not in ("0", "200"):
            raise RuntimeError(f"实验空间换取 token 失败: {j}")
        return {
            "access_token": j.get("access_token"),
            "username": j.get("un") or j.get("username"),
            "display_name": j.get("dis") or j.get("name") or j.get("un"),
        }

    def build_result(self, username, score, per_steps, started_ms, ended_ms, step_meta):
        """实验结果数据：总分 + 逐步得分（步骤数与申报书 3-6 一致）"""
        steps = []
        for p in per_steps:
            meta = step_meta.get(p["id"], {})
            steps.append({
                "seq": p["id"],
                "title": p["title"],
                "maxScore": p["points"],
                "score": p["score"],
                "expectTime": int(meta.get("minutes", 10)) * 60,
                "repeatCount": 1,
                "evaluation": "优" if p["score"] >= p["points"] * 0.85 else "良" if p["score"] >= p["points"] * 0.6 else "待改进",
                "scoringModel": meta.get("model", "确定性规则评分"),
                "remarks": "",
            })
        return {
            "username": username,
            "title": self.cfg["experiment_title"],
            "status": 1,
            "score": score,
            "startTime": int(started_ms),
            "endTime": int(ended_ms),
            "timeUsed": max(1, int((ended_ms - started_ms) / 1000)),
            "appid": self.cfg["appid"],
            "steps": steps,
        }

    def upload_result(self, access_token, payload):
        url = self._url(self.cfg["upload_path"], {"access_token": access_token})
        req = urllib.request.Request(url, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                                     headers={"Content-Type": "application/json;charset=utf-8"}, method="POST")
        return self._call(req)

    def upload_report(self, access_token, username, html):
        url = self._url(self.cfg["report_path"], {"access_token": access_token})
        body = {"username": username, "title": self.cfg["experiment_title"], "appid": self.cfg["appid"], "content": html}
        req = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                     headers={"Content-Type": "application/json;charset=utf-8"}, method="POST")
        return self._call(req)
