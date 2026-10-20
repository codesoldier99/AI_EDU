"""AI 问答助手：讲解原理、回答问题、画示意图 / 动画、推荐学习资源。

边界（铁律不变）：数值、判级、成绩一律由确定性代码给出；助手只负责解释与表达，
它说什么都不进成绩。OpenAI 兼容接口（通义千问 / DeepSeek 等），密钥只在服务端；
无密钥或调用失败时降级到离线知识库（kb.py），实验照常可用。

图片与动画：让模型直接写 SVG（动画用 SVG 自带的 <animate>），服务端清洗后返回，
浏览器用 <img> 显示——<img> 里的 SVG 不执行脚本，即使清洗有漏网之鱼也无害。
"""
import json
import re
import urllib.request

import kb

SYSTEM_PROMPT = """你是"面向人工智能产业链的精密光学元件表面瑕疵智能检测与三维形貌测量虚拟仿真实验"的 AI 讲解老师，面向本科生。
要求：
1. 直接、准确地回答学生的问题，先给结论，再用通俗的物理图像讲清"为什么"，必要时给公式和一个具体数字的例子。
2. 结合学生当前所在的实验步骤和他的当前参数来讲，让他能马上回到实验里验证。
3. 篇幅适中（一般 150–350 字），用 Markdown：可用 **加粗**、列表、`公式`。不要用表格和标题。
4. 只讨论与本实验相关的光学、测量、机器视觉、机器学习、质量检验、工业相机与光源选型问题；无关话题礼貌拒绝。
5. 不评价学生成绩（成绩由系统的确定性规则给出）。
6. 用简体中文。最后一行写"延伸关键词：词1；词2；词3"，给 2–3 个适合在视频网站搜索的中文关键词。"""

SVG_PROMPT = """你是光学与机器视觉教学插图画师。请为下面的问题画一张**教学示意图**，只输出一段完整的 SVG 代码，不要任何解释、不要 Markdown 代码块。
硬性要求：
- 根元素 <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">，第一个元素是深色背景 <rect width="640" height="360" fill="#0a0e17"/>；
- 文字用中文，fill 用浅色（#e6ecf5 / #9aa8bd），字号 12–18，左上角写标题；
- 用线条、多边形、圆、箭头表现光路与结构，颜色鲜明（光线用彩色）；物理关系必须正确；
- 禁止 <script>、<foreignObject>、<image>、事件属性（on*）、外部链接；
{anim}
- 总长度不超过 6000 字符。"""

ANIM_REQ = "- 这是一段**动画**：必须用 SVG 原生 <animate> / <animateTransform>（dur 3–8s，repeatCount=\"indefinite\"）让关键量动起来（如光线移动、角度变化、样品升降），让学生看到因果关系。"
STATIC_REQ = "- 静态图即可，可以有少量 <animate> 强调重点。"

SVG_RE = re.compile(r"<svg[\s\S]*?</svg>", re.I)
BAD_TAG = re.compile(r"<\s*(script|foreignObject|iframe|image|use|a|style)\b[\s\S]*?(</\s*\1\s*>|/>)", re.I)
BAD_ATTR = re.compile(r"\s(on[a-z]+|href|xlink:href)\s*=\s*(\"[^\"]*\"|'[^']*')", re.I)
KW_RE = re.compile(r"延伸关键词[:：]\s*(.+)$", re.M)


# 英文界面：学生可能是留学生，回答与图中文字一律用英文（专业术语可在括号里附中文）
EN_NOTE = "\n\nIMPORTANT: The student is using the English interface (possibly an international student). Answer entirely in English; you may add the Chinese term in parentheses after a key technical term. Keep the same keyword line format as instructed above."
EN_SVG_NOTE = "\n\nAll visible text labels in the SVG must be in English."


def sanitize_svg(text):
    """只留一段 SVG，剥掉脚本、外链与事件属性。失败返回 None。"""
    m = SVG_RE.search(text or "")
    if not m:
        return None
    s = m.group(0)
    for _ in range(3):
        s = BAD_TAG.sub("", s)
    s = BAD_ATTR.sub("", s)
    if "xmlns=" not in s[:200]:
        s = s.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"', 1)
    if len(s) > 60000:
        return None
    return s


def _ctx_text(ctx):
    ctx = ctx or {}
    parts = []
    if ctx.get("step"):
        parts.append(f"学生当前在第 {ctx.get('step')} 步「{ctx.get('title', '')}」。任务：{ctx.get('task', '')}")
    elif ctx.get("title"):
        parts.append(f"学生当前在「{ctx.get('title')}」。{ctx.get('task', '')}")
    if ctx.get("extra"):
        parts.append(f"学生当前的参数与读数：{ctx.get('extra')}")
    return "\n".join(parts)


class Tutor:
    def __init__(self, cfg=None, opener=None):
        cfg = cfg or {}
        self.base_url = (cfg.get("base_url") or "").rstrip("/")
        self.api_key = cfg.get("api_key") or ""
        self.model = cfg.get("model") or "qwen-plus"
        self.timeout = cfg.get("timeout_s", 90)
        self._open = opener or urllib.request.urlopen

    @property
    def enabled(self):
        return bool(self.base_url and self.api_key)

    # ---- 统一入口 ----
    def ask(self, kind, question, ctx=None, history=None):
        """kind: chat（问答）| explain（讲解本步）| image（示意图）| animate（动画）| resources（学习资源）"""
        ctx = ctx or {}
        q = (question or "").strip()
        step = int(ctx.get("step") or 0)
        if kind == "explain" and step in kb.STEP_TOPIC:
            topic = kb.TOPIC[kb.STEP_TOPIC[step]]
        else:
            topic = kb.match(q, step, str(ctx.get("title", "")) + " " + str(ctx.get("extra", ""))[:300])
        if kind == "resources":
            return {"answer": f"关于「{topic['name']}」，下面这些入口可以继续深入（视频、慕课、百科、文献）：", "resources": kb.resources(topic), "mode": "offline"}
        if kind in ("image", "animate"):
            return self._draw(kind, q or f"{ctx.get('title', '')}的原理", ctx, topic)
        if kind == "explain" and not q:
            q = f"请讲解第 {ctx.get('step', '')} 步「{ctx.get('title', '')}」背后的原理：我要做什么、为什么这样做、要注意什么。"
        return self._chat(q, ctx, history, topic)

    def _chat(self, q, ctx, history, topic):
        if self.enabled:
            try:
                msgs = [{"role": "system", "content": SYSTEM_PROMPT + (EN_NOTE if ctx.get("lang") == "en" else "")}]
                for h in (history or [])[-6:]:
                    if h.get("role") in ("user", "assistant") and h.get("content"):
                        msgs.append({"role": h["role"], "content": str(h["content"])[:1200]})
                msgs.append({"role": "user", "content": (_ctx_text(ctx) + "\n\n学生的问题：" + q).strip()})
                text = self._llm(msgs, max_tokens=900, temperature=0.5)
                kws = []
                m = KW_RE.search(text)
                if m:
                    kws = [k.strip() for k in re.split(r"[；;,，、]", m.group(1)) if k.strip()]
                    text = KW_RE.sub("", text).strip()
                return {"answer": text, "resources": kb.resources(topic, kws)[:5], "mode": "llm", "topic": topic["key"]}
            except Exception:  # 降级，不让学生卡住
                pass
        return {"answer": topic["text"], "resources": kb.resources(topic)[:4], "mode": "offline", "topic": topic["key"]}

    def _draw(self, kind, q, ctx, topic):
        if self.enabled:
            try:
                prompt = SVG_PROMPT.format(anim=ANIM_REQ if kind == "animate" else STATIC_REQ) + (EN_SVG_NOTE if ctx.get("lang") == "en" else "")
                text = self._llm([{"role": "system", "content": prompt},
                                  {"role": "user", "content": (_ctx_text(ctx) + "\n\n要画的内容：" + q).strip()}],
                                 max_tokens=4000, temperature=0.3)
                svg = sanitize_svg(text)
                if svg:
                    return {"answer": f"{'动画' if kind == 'animate' else '示意图'}：{q[:60]}", "svg": svg, "mode": "llm", "topic": topic["key"]}
            except Exception:
                pass
        return {"answer": f"「{topic['name']}」的{'动画演示' if kind == 'animate' else '示意图'}（内置）", "svg": kb.SVG[topic["key"]], "mode": "offline", "topic": topic["key"]}

    def _llm(self, messages, max_tokens=600, temperature=0.4):
        body = {"model": self.model, "temperature": temperature, "max_tokens": max_tokens, "messages": messages}
        req = urllib.request.Request(self.base_url + "/chat/completions", data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.api_key}"}, method="POST")
        with self._open(req, timeout=self.timeout) as r:
            j = json.loads(r.read().decode("utf-8"))
        return j["choices"][0]["message"]["content"].strip()
