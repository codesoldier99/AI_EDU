"""专周规格与学生名单的读取与校验。

规格文件（公开，进 git）：`data/practicum/<code>.yaml`
名单文件（含个人信息，不进 git）：`data/practicum/roster.local.yaml`
私有材料目录（隐藏测试、试卷，不进 git）：`data/practicum/private/`
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from packages.core.config import ROOT

PRACTICUM_DIR = ROOT / "data" / "practicum"
PRIVATE_DIR = PRACTICUM_DIR / "private"
WORK_DIR = ROOT / "var" / "practicum"          # 拉下来的学生仓库、判分日志、导出包

CLASSES = ("exp", "ctrl")                        # 实验班 / 对照班


@dataclass
class TransferTask:
    code: str             # T-PY-01-04
    kp: str               # 对应知识点代码
    path: str             # 学生仓库内的目录，如 tasks/t04_func_params
    hidden_test: str      # 私有目录下的隐藏测试文件名
    title: str = ""
    timeout_s: int = 20


@dataclass
class PracticumSpec:
    code: str
    name: str
    start: str
    end: str
    deadline: str                       # 迁移任务截止时刻（以此刻之前的最后一次提交为准）
    kps: list[str]
    tasks: list[TransferTask]
    papers: dict[str, str]              # role -> 考试代码：pre / review / post_t1 / post_t2
    retention_gap_days: float = 2.0
    response_theta: float = 0.75
    conventional_theta: float = 0.95
    oral_per_student: int = 3
    tz: str = "+08:00"
    notes: str = ""
    # 分批下发的迁移任务（每批不超过 3 个：练习选点只看学生手上最近的 3 个任务）
    batches: list = field(default_factory=list)

    @property
    def project_code(self) -> str:
        return f"PRJ-{self.code}"

    def task_for_kp(self, kp: str) -> TransferTask | None:
        return next((t for t in self.tasks if t.kp == kp), None)

    def task(self, code: str) -> TransferTask | None:
        return next((t for t in self.tasks if t.code == code), None)


@dataclass
class RosterEntry:
    sid: str                  # 学号（系统内身份）
    name: str
    klass: str                # exp / ctrl
    gitee_repo: str = ""      # 形如 owner/py-week-<学号>；对照班可为空
    extra: dict = field(default_factory=dict)


def _yaml(path: Path) -> dict:
    import yaml  # 种子与规格文件统一用 YAML；服务器已安装（见 scripts/seed.py）

    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def spec_path(code_or_path: str) -> Path:
    p = Path(code_or_path)
    if p.suffix in (".yaml", ".yml") and p.exists():
        return p
    cand = PRACTICUM_DIR / f"{code_or_path.lower()}.yaml"
    if cand.exists():
        return cand
    raise FileNotFoundError(f"找不到专周规格：{code_or_path}（应在 {PRACTICUM_DIR}）")


def load_spec(code_or_path: str) -> PracticumSpec:
    d = _yaml(spec_path(code_or_path))["practicum"]
    tasks = [TransferTask(**t) for t in d.get("tasks", [])]
    spec = PracticumSpec(
        code=d["code"], name=d["name"], start=str(d["start"]), end=str(d["end"]),
        deadline=str(d["deadline"]), kps=list(d["kps"]), tasks=tasks,
        papers=dict(d.get("papers", {})),
        retention_gap_days=float(d.get("retention_gap_days", 2.0)),
        response_theta=float(d.get("response_theta", 0.75)),
        conventional_theta=float(d.get("conventional_theta", 0.95)),
        oral_per_student=int(d.get("oral_per_student", 3)),
        tz=str(d.get("tz", "+08:00")), notes=str(d.get("notes", "")),
        batches=[list(b) for b in d.get("batches", [])],
    )
    validate_spec(spec)
    return spec


def validate_spec(spec: PracticumSpec) -> None:
    """规格自检：只查结构，不查数据库（数据库侧的检查在 cli init 里做）。"""
    if len(set(spec.kps)) != len(spec.kps):
        raise ValueError("kps 有重复")
    for t in spec.tasks:
        if t.kp not in spec.kps:
            raise ValueError(f"迁移任务 {t.code} 指向的知识点 {t.kp} 不在 kps 里")
    codes = [t.code for t in spec.tasks]
    if len(set(codes)) != len(codes):
        raise ValueError("迁移任务代码重复")
    kps_with_task = [t.kp for t in spec.tasks]
    if len(set(kps_with_task)) != len(kps_with_task):
        # 一个知识点只配一个迁移任务：否则"迁移层通过"的口径会因任务数不同而不可比
        raise ValueError("同一知识点配了多个迁移任务")
    flat = [c for b in spec.batches for c in b]
    if flat and (sorted(flat) != sorted(codes)):
        raise ValueError("batches 必须恰好覆盖全部迁移任务各一次")
    if any(len(b) > 3 for b in spec.batches):
        raise ValueError("每批最多 3 个任务（练习选点只看最近的 3 个任务）")
    for role in spec.papers:
        if role not in ("pre", "review", "post_t1", "post_t2"):
            raise ValueError(f"未知试卷角色 {role}；可用 pre/review/post_t1/post_t2")


def load_roster(path: str | Path | None = None) -> list[RosterEntry]:
    p = Path(path) if path else PRACTICUM_DIR / "roster.local.yaml"
    if not p.exists():
        raise FileNotFoundError(
            f"找不到名单 {p}。复制 data/practicum/roster.example.yaml 为 roster.local.yaml 后填写。")
    rows = _yaml(p).get("students", [])
    out: list[RosterEntry] = []
    seen: set[str] = set()
    for r in rows:
        sid = str(r["sid"]).strip()
        if sid in seen:
            raise ValueError(f"名单里学号重复：{sid}")
        seen.add(sid)
        klass = str(r.get("klass", "")).strip()
        if klass not in CLASSES:
            raise ValueError(f"{sid} 的 klass 应为 exp 或 ctrl，实际为 {klass!r}")
        repo = str(r.get("gitee_repo") or "").strip().strip("/")
        if repo.startswith("http"):
            # 允许直接粘贴网页地址，统一成 owner/repo
            repo = repo.split("gitee.com/", 1)[-1].removesuffix(".git").strip("/")
        if repo and repo.count("/") != 1:
            raise ValueError(f"{sid} 的 gitee_repo 应为 owner/repo，实际为 {repo!r}")
        out.append(RosterEntry(sid=sid, name=str(r.get("name", "")), klass=klass,
                               gitee_repo=repo))
    return out
