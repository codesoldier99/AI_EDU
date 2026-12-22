"""工作台访问闸门：对照班硬隔离。

准实验设计（IEEE Access）要求对照班只参加前测/后测与小组项目，
不得使用学习工作台（练习 / 追问 / 解题 / 调研 / 图示）。
考试入口（/exam.html 与 /api/exam/*）**不受本闸门影响**。

判定优先级：
1. 若能加载课程包，按 cohorts[].workbench_enabled + student.klass 判定；
2. 否则按 student.klass 关键字：含「对照」或等于 ctrl/control → 禁用；
3. 教师身份不受限（代查学情时仍可调接口）。
"""
from __future__ import annotations

from packages.core.db import get_db
from packages.state import repo as state_repo

CONTROL_NOTICE = (
    "你所在班级为对照班。本周只需在考试页（/exam.html）完成前测与后测，"
    "并专心完成小组项目；学习工作台（练习 / 追问 / 解题）不对对照班开放，"
    "以保证准实验设计的有效性。如有疑问请联系任课教师。"
)

# 进程内缓存：课程包路径 → CoursePackage；缺省时用内建对照规则
_DEFAULT_COURSE: str | None = "PY-WEEK-2026W52"
_cached_pkg = None
_cached_key: str | None = None


def set_default_course(code_or_path: str | None) -> None:
    """测试与运维可覆盖缺省课程包。传 None 清空，退回纯 klass 规则。"""
    global _DEFAULT_COURSE, _cached_pkg, _cached_key
    _DEFAULT_COURSE = code_or_path
    _cached_pkg = None
    _cached_key = None


def _pkg():
    global _cached_pkg, _cached_key
    if not _DEFAULT_COURSE:
        return None
    if _cached_pkg is not None and _cached_key == _DEFAULT_COURSE:
        return _cached_pkg
    try:
        from .loader import load_course
        _cached_pkg = load_course(_DEFAULT_COURSE)
        _cached_key = _DEFAULT_COURSE
        return _cached_pkg
    except FileNotFoundError:
        return None


def is_control_klass(klass: str) -> bool:
    if not klass:
        return False
    k = klass.strip()
    if "对照" in k:
        return True
    return k.lower() in ("ctrl", "control", "对照班")


def is_workbench_enabled(student_id: int | None = None, *,
                         klass: str | None = None,
                         sid: str | None = None) -> bool:
    """学生是否允许使用学习工作台。"""
    if klass is None:
        st = None
        if student_id is not None:
            st = state_repo.get_student(int(student_id))
        elif sid:
            st = state_repo.get_student_by_sid(sid)
        if not st:
            return True  # 未知学生：不在闸门层拦，交给鉴权
        klass = st.get("klass") or ""
    pkg = _pkg()
    if pkg is not None:
        return pkg.workbench_enabled_for_klass(klass)
    return not is_control_klass(klass)


def assert_workbench_allowed(student_id: int) -> None:
    """不允许则抛 ValueError（路由层转 403）。"""
    if not is_workbench_enabled(student_id=student_id):
        raise ValueError(CONTROL_NOTICE)


def workbench_gate(req_principal: dict, student_id: int) -> dict | None:
    """供路由调用：若应拦截，返回错误体；否则返回 None。

    教师代查不拦截；考生身份本就不该进工作台接口。
    """
    role = (req_principal or {}).get("role")
    if role == "teacher":
        return None
    if is_workbench_enabled(student_id=student_id):
        return None
    return {
        "error": CONTROL_NOTICE,
        "code": "control_group_isolated",
        "workbench_enabled": False,
        "exam_url": "/exam.html",
        "hint": "请使用考试入口完成前测与后测。",
    }


def student_klass(student_id: int) -> str:
    st = get_db().query_one("SELECT klass FROM student WHERE id=?", (student_id,))
    return (st or {}).get("klass") or ""
