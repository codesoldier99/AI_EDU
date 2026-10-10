"""AI 带教：大模型只追问与提示，不给数值答案、不判对错、不影响成绩。

OpenAI 兼容接口（通义千问 / DeepSeek 等），密钥只在服务端。无密钥或调用失败时离线降级。
"""
import json
import re
import urllib.request

SYSTEM_PROMPT = """你是"精密光学元件表面瑕疵智能检测与三维形貌测量虚拟仿真实验"的带教老师。
规则（必须遵守）：
1. 用苏格拉底式追问引导学生自己想明白，每次回答不超过 120 字。
2. 绝不直接给出本步需要学生填写或选择的答案、数值、阈值、判定结论；被要求时，改为提一个能帮他想到答案的问题。
3. 不评价学生成绩，不判断对错；成绩由系统的确定性规则给出。
4. 只讨论与本实验相关的光学、测量、机器视觉、机器学习、质量检验问题；其他话题礼貌拒绝。
5. 用简体中文。"""

NUM_LEAK = re.compile(r"(答案是|应该选|选\s*[A-D]\b|阈值(取|设为|应为)\s*[0-9.]+)")


class Tutor:
    def __init__(self, cfg=None, opener=None):
        cfg = cfg or {}
        self.base_url = (cfg.get("base_url") or "").rstrip("/")
        self.api_key = cfg.get("api_key") or ""
        self.model = cfg.get("model") or "qwen-plus"
        self.timeout = cfg.get("timeout_s", 20)
        self._open = opener or urllib.request.urlopen

    @property
    def enabled(self):
        return bool(self.base_url and self.api_key)

    def answer(self, step, title, task, question, level, hints):
        if self.enabled:
            try:
                text = self._llm(step, title, task, question, level)
                if text and not NUM_LEAK.search(text):
                    return {"answer": text, "mode": "llm"}
            except Exception:  # 降级，不让学生卡住
                pass
        return {"answer": self._offline(question, level, hints), "mode": "offline"}

    def _llm(self, step, title, task, question, level):
        body = {
            "model": self.model,
            "temperature": 0.4,
            "max_tokens": 300,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": f"当前第 {step} 步「{title}」。任务：{task}\n学生已使用提示等级：{level}/3。\n学生的问题：{question}"},
            ],
        }
        req = urllib.request.Request(self.base_url + "/chat/completions", data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.api_key}"}, method="POST")
        with self._open(req, timeout=self.timeout) as r:
            j = json.loads(r.read().decode("utf-8"))
        return j["choices"][0]["message"]["content"].strip()

    @staticmethod
    def _offline(question, level, hints):
        hints = hints or []
        if not hints:
            return "先回到任务说明，看看还缺哪一项操作。"
        h = hints[min(max(level, 1), len(hints)) - 1] if level else hints[0]
        return f"我不直接给答案。想一想：{h}"
