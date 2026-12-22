"""加载与校验 course.yaml；可桥接现有 practicum 规格。"""
from __future__ import annotations

from pathlib import Path

from packages.core.config import ROOT

from .schema import (
    AntiCheatThresholds,
    AssessmentPaths,
    CohortDef,
    CoursePackage,
    GitAuditRubric,
    MigrationTaskDef,
)

COURSES_DIR = ROOT / "data" / "courses"


def _yaml(path: Path) -> dict:
    import yaml

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def course_path(code_or_path: str) -> Path:
    """解析课程包路径：绝对/相对 yaml，或 data/courses/<CODE>/course.yaml。"""
    p = Path(code_or_path)
    if p.suffix in (".yaml", ".yml"):
        if p.is_absolute() and p.exists():
            return p
        cand = (ROOT / p).resolve() if not p.is_absolute() else p
        if cand.exists():
            return cand
        if p.exists():
            return p.resolve()
    # 按课程代码查目录
    code = code_or_path.strip().rstrip("/")
    for cand in (
        COURSES_DIR / code / "course.yaml",
        COURSES_DIR / code.upper() / "course.yaml",
        COURSES_DIR / code.lower() / "course.yaml",
    ):
        if cand.exists():
            return cand
    raise FileNotFoundError(
        f"找不到课程包：{code_or_path}（应在 {COURSES_DIR}/<CODE>/course.yaml）")


def _parse_git_audit(raw: dict | None) -> GitAuditRubric:
    raw = raw or {}
    ac_raw = raw.get("anti_cheat") or {}
    ac = AntiCheatThresholds(
        author_committer_mismatch_warn=bool(
            ac_raw.get("author_committer_mismatch_warn", True)),
        bulk_commit_window_seconds=int(ac_raw.get("bulk_commit_window_seconds", 3)),
        bulk_commit_threshold=int(ac_raw.get("bulk_commit_threshold", 5)),
        max_same_second_cluster=int(ac_raw.get("max_same_second_cluster", 4)),
    )
    return GitAuditRubric(
        allow_public_repo=bool(raw.get("allow_public_repo", True)),
        max_group_size=int(raw.get("max_group_size", 6)),
        require_owners=bool(raw.get("require_owners", True)),
        require_ai_usage=bool(raw.get("require_ai_usage", True)),
        require_tests=bool(raw.get("require_tests", True)),
        anti_cheat=ac,
    )


def _parse_assessments(raw: dict | None) -> AssessmentPaths:
    raw = raw or {}
    # 兼容 papers: {pre: CODE} 写法
    papers = raw.get("papers") or {}
    return AssessmentPaths(
        pre_exam=str(raw.get("pre_exam") or papers.get("pre") or ""),
        review_exam=str(raw.get("review_exam") or papers.get("review") or ""),
        post_exam_t1=str(raw.get("post_exam_t1") or papers.get("post_t1") or ""),
        post_exam_t2=str(raw.get("post_exam_t2") or papers.get("post_t2") or ""),
        practice_bank=str(raw.get("practice_bank") or ""),
        papers_dir=str(raw.get("papers_dir") or ""),
    )


def _from_dict(d: dict) -> CoursePackage:
    cohorts = [
        CohortDef(
            id=str(c["id"]),
            label=str(c.get("label") or c["id"]),
            klass=str(c.get("klass") or c.get("label") or c["id"]),
            workbench_enabled=bool(c.get("workbench_enabled", True)),
        )
        for c in (d.get("cohorts") or [])
    ]
    tasks = [
        MigrationTaskDef(
            code=str(t["code"]), kp=str(t["kp"]), path=str(t["path"]),
            hidden_test=str(t.get("hidden_test") or ""),
            title=str(t.get("title") or ""),
            timeout_s=int(t.get("timeout_s") or 20),
        )
        for t in (d.get("tasks") or d.get("migration_tasks") or [])
    ]
    know = d.get("knowledge") or {}
    return CoursePackage(
        code=str(d["code"]),
        name=str(d.get("name") or d["code"]),
        language=str(d.get("language") or "python"),
        start=str(d.get("start") or ""),
        end=str(d.get("end") or ""),
        deadline=str(d.get("deadline") or ""),
        tz=str(d.get("tz") or "+08:00"),
        notes=str(d.get("notes") or ""),
        cohorts=cohorts,
        kps=list(d.get("kps") or know.get("kps") or []),
        knowledge_graph=str(d.get("knowledge_graph") or know.get("graph") or ""),
        practicum_spec=str(d.get("practicum_spec") or ""),
        assessments=_parse_assessments(d.get("assessments") or d),
        tasks=tasks,
        batches=[list(b) for b in (d.get("batches") or [])],
        git_audit=_parse_git_audit(d.get("git_audit")),
        retention_gap_days=float(d.get("retention_gap_days", 2.0)),
        response_theta=float(d.get("response_theta", 0.75)),
        conventional_theta=float(d.get("conventional_theta", 0.95)),
        oral_per_student=int(d.get("oral_per_student", 3)),
        icebreaker_score_below=float(d.get("icebreaker_score_below", 60.0)),
    )


def _merge_practicum(pkg: CoursePackage) -> CoursePackage:
    """若声明了 practicum_spec，用旧规格补齐缺省字段（向后兼容）。"""
    if not pkg.practicum_spec:
        return pkg
    from packages.practicum.config import load_spec

    spec = load_spec(pkg.practicum_spec)
    if not pkg.kps:
        pkg.kps = list(spec.kps)
    if not pkg.tasks:
        pkg.tasks = [
            MigrationTaskDef(code=t.code, kp=t.kp, path=t.path,
                             hidden_test=t.hidden_test, title=t.title,
                             timeout_s=t.timeout_s)
            for t in spec.tasks
        ]
    if not pkg.batches:
        pkg.batches = [list(b) for b in spec.batches]
    if not pkg.start:
        pkg.start = spec.start
    if not pkg.end:
        pkg.end = spec.end
    if not pkg.deadline:
        pkg.deadline = spec.deadline
    a = pkg.assessments
    if not a.pre_exam and "pre" in spec.papers:
        a.pre_exam = spec.papers["pre"]
    if not a.review_exam and "review" in spec.papers:
        a.review_exam = spec.papers["review"]
    if not a.post_exam_t1 and "post_t1" in spec.papers:
        a.post_exam_t1 = spec.papers["post_t1"]
    if not a.post_exam_t2 and "post_t2" in spec.papers:
        a.post_exam_t2 = spec.papers["post_t2"]
    return pkg


def load_course(code_or_path: str) -> CoursePackage:
    path = course_path(code_or_path)
    raw = _yaml(path)
    if "course" not in raw:
        raise ValueError(f"{path} 缺少顶层键 course:")
    pkg = _from_dict(raw["course"])
    pkg = _merge_practicum(pkg)
    validate_course(pkg, path=path)
    return pkg


def validate_course(pkg: CoursePackage, path: Path | None = None) -> list[str]:
    """结构校验。返回警告列表；硬错误直接 raise。"""
    warnings: list[str] = []
    if not pkg.code:
        raise ValueError("course.code 不能为空")
    if not pkg.cohorts:
        raise ValueError("course.cohorts 至少需要一个队列（含 workbench_enabled）")
    ids = [c.id for c in pkg.cohorts]
    if len(set(ids)) != len(ids):
        raise ValueError("cohorts.id 有重复")
    klasses = [c.klass for c in pkg.cohorts]
    if len(set(klasses)) != len(klasses):
        raise ValueError("cohorts.klass 有重复")
    if not any(c.workbench_enabled for c in pkg.cohorts):
        warnings.append("所有队列都关闭了工作台——实验班将无法练习")
    if not any(not c.workbench_enabled for c in pkg.cohorts):
        warnings.append("没有对照队列（workbench_enabled: false）——准实验隔离将失效")

    if pkg.kps and len(set(pkg.kps)) != len(pkg.kps):
        raise ValueError("kps 有重复")
    for t in pkg.tasks:
        if pkg.kps and t.kp not in pkg.kps:
            raise ValueError(f"迁移任务 {t.code} 的知识点 {t.kp} 不在 kps 里")
    codes = [t.code for t in pkg.tasks]
    if len(set(codes)) != len(codes):
        raise ValueError("迁移任务代码重复")
    kps_with_task = [t.kp for t in pkg.tasks]
    if len(set(kps_with_task)) != len(kps_with_task):
        raise ValueError("同一知识点配了多个迁移任务")
    flat = [c for b in pkg.batches for c in b]
    if flat and sorted(flat) != sorted(codes):
        raise ValueError("batches 必须恰好覆盖全部迁移任务各一次")
    if any(len(b) > 3 for b in pkg.batches):
        raise ValueError("每批最多 3 个任务（练习选点只看最近的 3 个任务）")

    ga = pkg.git_audit
    if ga.max_group_size < 1 or ga.max_group_size > 12:
        raise ValueError("git_audit.max_group_size 应在 1–12")
    if ga.anti_cheat.bulk_commit_window_seconds < 1:
        raise ValueError("bulk_commit_window_seconds 须 ≥ 1")

    if pkg.knowledge_graph:
        gp = ROOT / pkg.knowledge_graph
        if not gp.exists():
            warnings.append(f"knowledge.graph 文件不存在：{pkg.knowledge_graph}")
    if pkg.practicum_spec:
        from packages.practicum.config import PRACTICUM_DIR, spec_path
        try:
            spec_path(pkg.practicum_spec)
        except FileNotFoundError:
            # 也允许相对仓库根
            if not (ROOT / pkg.practicum_spec).exists() and not (
                    PRACTICUM_DIR / f"{pkg.practicum_spec.lower()}.yaml").exists():
                warnings.append(f"practicum_spec 找不到：{pkg.practicum_spec}")

    # 路径侧提示（私有材料可不存在于公开仓库）
    a = pkg.assessments
    if a.practice_bank and not (ROOT / a.practice_bank).exists():
        warnings.append(f"practice_bank 尚未就位（可能在 private/）：{a.practice_bank}")
    if path is None:
        return warnings
    return warnings


def to_practicum_spec(pkg: CoursePackage):
    """把课程包桥接为旧 PracticumSpec，供现有 CLI 复用。"""
    from packages.practicum.config import PracticumSpec, TransferTask

    return PracticumSpec(
        code=pkg.code, name=pkg.name, start=pkg.start, end=pkg.end,
        deadline=pkg.deadline, kps=list(pkg.kps),
        tasks=[TransferTask(code=t.code, kp=t.kp, path=t.path,
                            hidden_test=t.hidden_test, title=t.title,
                            timeout_s=t.timeout_s) for t in pkg.tasks],
        papers=pkg.papers(),
        retention_gap_days=pkg.retention_gap_days,
        response_theta=pkg.response_theta,
        conventional_theta=pkg.conventional_theta,
        oral_per_student=pkg.oral_per_student,
        tz=pkg.tz, notes=pkg.notes,
        batches=[list(b) for b in pkg.batches],
    )


def init_course_dir(code: str, *, name: str = "", language: str = "python",
                    template: str | None = "PY-WEEK-2026W52") -> Path:
    """脚手架：复制参考课程包目录结构（不含私有试卷/隐藏测试）。"""
    import re

    dest = COURSES_DIR / code
    dest.mkdir(parents=True, exist_ok=True)
    out = dest / "course.yaml"
    if out.exists():
        raise FileExistsError(f"已存在 {out}，拒绝覆盖")
    if template:
        src = course_path(template)
        text = src.read_text(encoding="utf-8")
        # 只改 code/name/language 顶层，其余留给教师编辑
        text = text.replace(f"code: {template}", f"code: {code}", 1)
        if name:
            text = re.sub(r"(?m)^(\s*name:\s*).+$", rf"\g<1>{name}", text, count=1)
        if language:
            text = re.sub(r"(?m)^(\s*language:\s*).+$", rf"\g<1>{language}", text, count=1)
        out.write_text(text, encoding="utf-8")
    else:
        out.write_text(
            f"course:\n  code: {code}\n  name: {name or code}\n  language: {language}\n"
            "  cohorts:\n"
            "    - {id: exp, label: 实验班, klass: 实验班, workbench_enabled: true}\n"
            "    - {id: ctrl, label: 对照班, klass: 对照班, workbench_enabled: false}\n"
            "  kps: []\n  tasks: []\n  batches: []\n"
            "  assessments:\n    pre_exam: ''\n    post_exam_t1: ''\n"
            "  git_audit:\n    allow_public_repo: true\n    max_group_size: 6\n",
            encoding="utf-8",
        )
    repos = dest / "repos.example.csv"
    if not repos.exists():
        repos.write_text("sid,repo_path,group_id\n", encoding="utf-8")
    return out
