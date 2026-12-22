"""声明式通用课程包（course.yaml）。

把专周/实训从「硬编码的 Python 周」解耦出来：教师改一份 YAML 即可开新课
（C++ / Java / 数据结构 / 机器学习……），不必改应用代码。

本包只读配置、做校验与访问判定，**不写掌握度、不调大模型**。
"""
from .access import (
    CONTROL_NOTICE,
    assert_workbench_allowed,
    is_workbench_enabled,
    workbench_gate,
)
from .loader import (
    COURSES_DIR,
    course_path,
    init_course_dir,
    load_course,
    validate_course,
)
from .schema import CohortDef, CoursePackage, GitAuditRubric

__all__ = [
    "CONTROL_NOTICE",
    "COURSES_DIR",
    "CohortDef",
    "CoursePackage",
    "GitAuditRubric",
    "assert_workbench_allowed",
    "course_path",
    "init_course_dir",
    "is_workbench_enabled",
    "load_course",
    "validate_course",
    "workbench_gate",
]
