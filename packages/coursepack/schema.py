"""course.yaml 的结构化 schema。

字段刻意保持与现有 practicum 规格可互操作：加载后可 bridge 到
`packages.practicum.config.PracticumSpec`，旧 CLI 不破。
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class CohortDef:
    """班级/队列定义。

    `klass` 写入 student.klass，也是教师 ACL 白名单的键。
    `workbench_enabled=False` 的队列硬隔离学习工作台（对照班），考试入口不受影响。
    """
    id: str                          # exp / ctrl / ...
    label: str                       # 展示名
    klass: str                       # DB 班级名，如 实验班 / 对照班
    workbench_enabled: bool = True


@dataclass
class MigrationTaskDef:
    code: str
    kp: str
    path: str
    hidden_test: str = ""
    title: str = ""
    timeout_s: int = 20


@dataclass
class AntiCheatThresholds:
    """Git 真实性遥测阈值。只告警/进例外摘要，不自动改分。"""
    author_committer_mismatch_warn: bool = True
    bulk_commit_window_seconds: int = 3
    bulk_commit_threshold: int = 5
    max_same_second_cluster: int = 4


@dataclass
class GitAuditRubric:
    allow_public_repo: bool = True
    max_group_size: int = 6
    require_owners: bool = True
    require_ai_usage: bool = True
    require_tests: bool = True
    anti_cheat: AntiCheatThresholds = field(default_factory=AntiCheatThresholds)


@dataclass
class AssessmentPaths:
    """前/后测与练习题路径或考试代码。路径相对仓库根；代码指向 exam.code。"""
    pre_exam: str = ""
    review_exam: str = ""
    post_exam_t1: str = ""
    post_exam_t2: str = ""
    practice_bank: str = ""
    papers_dir: str = ""


@dataclass
class CoursePackage:
    code: str
    name: str
    language: str = "python"
    start: str = ""
    end: str = ""
    deadline: str = ""
    tz: str = "+08:00"
    notes: str = ""

    cohorts: list[CohortDef] = field(default_factory=list)
    # 知识点：可内联列表，也可指向现有 course_*.yaml / practicum 规格
    kps: list[str] = field(default_factory=list)
    knowledge_graph: str = ""          # 相对路径，如 data/seed/course_py.yaml
    practicum_spec: str = ""           # 可选：桥接旧 practicum YAML

    assessments: AssessmentPaths = field(default_factory=AssessmentPaths)
    tasks: list[MigrationTaskDef] = field(default_factory=list)
    batches: list = field(default_factory=list)
    git_audit: GitAuditRubric = field(default_factory=GitAuditRubric)

    retention_gap_days: float = 2.0
    response_theta: float = 0.75
    conventional_theta: float = 0.95
    oral_per_student: int = 3
    icebreaker_score_below: float = 60.0   # 前测百分制低于此值触发破冰

    def cohort_by_klass(self, klass: str) -> CohortDef | None:
        return next((c for c in self.cohorts if c.klass == klass), None)

    def cohort_by_id(self, cid: str) -> CohortDef | None:
        return next((c for c in self.cohorts if c.id == cid), None)

    def papers(self) -> dict[str, str]:
        """与 practicum papers 角色对齐的映射。"""
        a = self.assessments
        out = {}
        if a.pre_exam:
            out["pre"] = a.pre_exam
        if a.review_exam:
            out["review"] = a.review_exam
        if a.post_exam_t1:
            out["post_t1"] = a.post_exam_t1
        if a.post_exam_t2:
            out["post_t2"] = a.post_exam_t2
        return out

    def workbench_enabled_for_klass(self, klass: str) -> bool:
        c = self.cohort_by_klass(klass)
        if c is not None:
            return bool(c.workbench_enabled)
        # 未在课程包登记的班级：对照班关键字硬禁用，其余默认开放
        if klass and ("对照" in klass or klass.lower() in ("ctrl", "control")):
            return False
        return True
