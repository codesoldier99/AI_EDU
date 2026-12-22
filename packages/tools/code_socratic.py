"""PR 苏格拉底关卡的确定性静态模式库。

铁律 3：代码正确性相关的判定必须走确定性工具。本模块识别常见 Python/编程
模式并生成固定题面与参考要点；无 API Key 时 agents/pr_gate 直接用这里，
有 Key 时也以这里的 pattern_hit 作为命题锚点。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass
class CodePattern:
    name: str
    title: str
    regex: str
    question: str
    keywords: list = field(default_factory=list)   # 作答命中这些词倾向通过
    anti_keywords: list = field(default_factory=list)
    flags: int = re.MULTILINE


PATTERNS: list[CodePattern] = [
    CodePattern(
        name="mutable_default_arg",
        title="可变默认参数",
        regex=r"def\s+\w+\s*\([^)]*=\s*(\[\]|\{\}|set\(\))",
        question=("这段代码的函数参数使用了可变默认值。请解释：为什么 `def f(x=[])` "
                  "这类写法在多次调用之间会出问题？正确的写法通常是什么？"),
        keywords=["共享", "可变", "默认", "None", "每次", "调用", "同一个", "对象", "危险"],
    ),
    CodePattern(
        name="utf8_sig_encoding",
        title="文件编码 utf-8-sig",
        regex=r"utf-?8-?sig|encoding\s*=\s*['\"]utf-8['\"]",
        question=("代码里涉及文件编码。请说明 `utf-8` 与 `utf-8-sig` 的区别，"
                  "以及在什么情况下必须用带 BOM 的编码打开 CSV/文本？"),
        keywords=["BOM", "bom", "Excel", "签名", "utf-8-sig", "兼容", "开头"],
    ),
    CodePattern(
        name="closure_legb",
        title="闭包与 LEGB",
        regex=r"nonlocal\s+\w+|^\s*global\s+\w+|def\s+\w+\([^)]*\):\n(?:[^\n]*\n){0,8}\s+def\s+\w+",
        question=("这段代码涉及嵌套函数/闭包。请用 LEGB 规则说明内部函数如何找到外部变量；"
                  "若要在内部函数里修改外层变量，应该用什么关键字？"),
        keywords=["LEGB", "legb", "局部", "闭包", "nonlocal", "global", "作用域", "enclosing"],
    ),
    CodePattern(
        name="generator_yield",
        title="生成器与 yield",
        regex=r"\byield\b",
        question=("代码使用了 `yield`。请解释生成器与普通函数返回 list 的区别："
                  "惰性求值意味着什么？迭代一次后能否再迭代？"),
        keywords=["惰性", "生成器", "一次", "迭代", "内存", "暂停", "状态", "next"],
    ),
    CodePattern(
        name="exception_handling",
        title="异常处理",
        regex=r"\bexcept\b|\braise\b|\btry\s*:",
        question=("请说明这段异常处理想捕获什么错误、为什么这样捕获是合适的；"
                  "裸 `except:` 或吞掉异常有什么风险？"),
        keywords=["捕获", "异常", "具体", "类型", "不要", "裸", "日志", "raise", "传播"],
    ),
    CodePattern(
        name="list_comprehension",
        title="列表推导式",
        regex=r"\[.+\sfor\s.+\sin\s.+\]",
        question=("请把这段推导式改写成等价的 for 循环，并说明推导式在可读性/性能上的取舍。"),
        keywords=["for", "append", "等价", "可读", "循环"],
    ),
    CodePattern(
        name="class_init",
        title="类与 __init__",
        regex=r"class\s+\w+|def\s+__init__\s*\(",
        question=("请说明 `__init__` 与实例属性、类属性的区别；"
                  "为什么不应把可变对象直接写在类体里当默认状态？"),
        keywords=["实例", "类属性", "self", "初始化", "可变", "共享"],
    ),
    CodePattern(
        name="file_with_context",
        title="with 文件上下文",
        regex=r"\bopen\s*\(|\bwith\s+open\b",
        question=("为什么读写文件推荐用 `with open(...)`？不用 with 时忘记 close 会导致什么？"),
        keywords=["关闭", "close", "上下文", "资源", "泄漏", "异常", "with"],
    ),
    CodePattern(
        name="dict_get_default",
        title="字典 get 与默认值",
        regex=r"\.get\s*\(|KeyError|setdefault\s*\(",
        question=("请解释 `dict.get(k, default)` 与 `dict[k]` 的差异，以及何时该用 setdefault。"),
        keywords=["KeyError", "默认", "get", "不存在", "setdefault"],
    ),
    CodePattern(
        name="slice_assignment",
        title="切片",
        regex=r"\[[^\]]*:[^\]]*\]",
        question=("请说明这段切片表达式的起止与步长含义，以及切片是否产生新对象。"),
        keywords=["起始", "结束", "步长", "新", "拷贝", "不含", "右"],
    ),
]


def detect_patterns(code: str, language: str = "python") -> list[CodePattern]:
    """按出现顺序返回命中的模式（去重）。"""
    del language  # 当前规则以 Python 为主；其它语言走 general
    hits = []
    seen = set()
    for p in PATTERNS:
        try:
            if re.search(p.regex, code or "", p.flags):
                if p.name not in seen:
                    seen.add(p.name)
                    hits.append(p)
        except re.error:
            continue
    return hits


def pick_primary(code: str, language: str = "python") -> CodePattern | None:
    hits = detect_patterns(code, language)
    return hits[0] if hits else None


def fallback_question(code: str, language: str = "python") -> tuple[str, str]:
    """返回 (pattern_name, question)。无命中时给通用题。"""
    p = pick_primary(code, language)
    if p:
        return p.name, p.question
    return "general_understanding", (
        "请用自己的话解释这段提交代码在做什么、关键边界条件是什么，"
        "以及如果输入为空/异常时会发生什么。"
    )


def evaluate_answer(answer: str, pattern_name: str) -> dict:
    """确定性关键词覆盖评价。返回 {passed, score, feedback, matched, missing}。"""
    answer = (answer or "").strip()
    if len(answer) < 12:
        return {
            "passed": False, "score": 0.0,
            "feedback": "作答过短，无法判断你是否理解这段代码。请用自己的话写清因果关系。",
            "matched": [], "missing": [],
        }
    pat = next((p for p in PATTERNS if p.name == pattern_name), None)
    if pattern_name == "general_understanding" or pat is None:
        tech = re.findall(
            r"(函数|变量|循环|异常|返回|参数|对象|列表|字典|文件|类|迭代|条件)",
            answer)
        score = min(1.0, 0.3 + 0.1 * len(set(tech)) + (0.2 if len(answer) > 60 else 0))
        passed = score >= 0.55 and len(answer) >= 40
        return {
            "passed": passed, "score": round(score, 3),
            "feedback": ("通过：能用自己的话说明代码意图。" if passed
                         else "需要补充：请具体说明输入、处理步骤与输出/副作用。"),
            "matched": list(set(tech)), "missing": [],
        }

    matched = [k for k in pat.keywords if k.lower() in answer.lower()]
    anti = [k for k in pat.anti_keywords if k.lower() in answer.lower()]
    need = max(2, min(3, len(pat.keywords) // 3 or 2))
    score = len(matched) / max(len(pat.keywords), 1)
    if anti:
        score *= 0.5
    passed = len(matched) >= need and len(answer) >= 30
    missing = [k for k in pat.keywords if k not in matched][:5]
    return {
        "passed": passed,
        "score": round(min(1.0, score + (0.15 if passed else 0)), 3),
        "feedback": (
            f"通过：命中要点 {matched}。" if passed
            else f"需要修订：建议谈到这些要点（示例）—— {', '.join(missing[:4])}。"
                 f"当前命中：{matched or '无'}。"
        ),
        "matched": matched,
        "missing": missing,
    }
