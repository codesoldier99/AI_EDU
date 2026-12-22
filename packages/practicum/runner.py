"""迁移任务判分：在隔离环境里跑教师端隐藏测试。

判分是确定性工具（铁律 3）：同一份提交、同一份隐藏测试，结果必然相同。
结果经 tracker 写入事件流（唯一通道，铁律 1）：
    event_type='lab'  source='practicum'
    source_ref='practicum:<专周>#task:<任务>#commit:<哈希>'
    is_correct = 全部用例通过

三种结局，口径必须分清（铁律 7「判不了 ≠ 判错」）：
- 通过 / 未通过：测试跑完了，有确定结果 → 写事件；
- 未提交：截止前没有这个目录 → **不写事件**（没交不是答错），导出时迁移层记为未通过；
- 判不了：沙箱起不来、测试框架自身崩溃 → **不写事件**，进教师队列，人工复核后重跑。

学生代码是不可信代码。默认用 Docker 跑（断网、限内存、限进程数）；
没有 Docker 时只能显式加 --allow-local 才在本机跑，且只限 CPU 时间与内存。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from packages.graph import repo as graph_repo
from packages.state import repo as state_repo
from packages.state import tracker

from . import gitee
from .config import PRIVATE_DIR, PracticumSpec, RosterEntry, TransferTask

DOCKER_IMAGE = os.environ.get("PRACTICUM_IMAGE", "python:3.11-slim")

# 测试框架只用标准库 unittest：服务器与学生机都不必装 pytest
HARNESS = r'''
import json, sys, unittest, io
loader = unittest.TestLoader()
suite = loader.discover(".", pattern="test_hidden*.py")
buf = io.StringIO()
res = unittest.TextTestRunner(stream=buf, verbosity=2).run(suite)
fails = [str(t[0]) for t in res.failures] + [str(t[0]) for t in res.errors]
print("__PRACTICUM_RESULT__" + json.dumps({
    "total": res.testsRun, "failed": len(res.failures), "errors": len(res.errors),
    "skipped": len(res.skipped), "failed_tests": fails[:20],
    "load_errors": [str(e)[:300] for e in getattr(loader, "errors", [])][:5],
}))
'''

AI_LINE = re.compile(r"是否使用\s*AI\s*[:：]\s*(是|否)")


@dataclass
class GradeResult:
    sid: str
    task: str
    kp: str
    status: str                     # passed / failed / missing / undetermined
    commit: str = ""
    total: int = 0
    failed: int = 0
    ai_used: int | None = None      # 学生在 AI_USAGE.md 里的自报：1 是 / 0 否 / None 未填
    detail: str = ""
    event_id: int = 0
    n_commits_on_task: int = 0
    extra: dict = field(default_factory=dict)


def docker_available() -> bool:
    if not shutil.which("docker"):
        return False
    try:
        return subprocess.run(["docker", "info"], capture_output=True, timeout=10, check=False).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def read_ai_usage(task_dir: Path) -> int | None:
    f = task_dir / "AI_USAGE.md"
    if not f.exists():
        return None
    m = AI_LINE.search(f.read_text(encoding="utf-8", errors="ignore"))
    if not m:
        return None
    return 1 if m.group(1) == "是" else 0


def _limits() -> None:  # pragma: no cover - 只在子进程里执行
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))


def run_tests(work: Path, timeout_s: int, sandbox: str) -> tuple[str, dict]:
    """返回 (status, info)。status ∈ passed/failed/undetermined。"""
    (work / "_harness.py").write_text(HARNESS, encoding="utf-8")
    if sandbox == "docker":
        cmd = ["docker", "run", "--rm", "--network", "none", "--memory", "256m",
               "--cpus", "1", "--pids-limit", "64", "--read-only", "--tmpfs", "/tmp",
               "-v", f"{work}:/work:ro", "-w", "/work", "-e", "PYTHONDONTWRITEBYTECODE=1",
               DOCKER_IMAGE, "python", "_harness.py"]
        kw: dict = {}
    else:
        # 本机模式：清空环境变量（不把令牌之类的东西暴露给学生代码），限 CPU 与内存
        cmd = [sys.executable, "-c",
               "import sys; sys.path.insert(0, '.'); exec(open('_harness.py').read())"]
        kw = {"cwd": work, "env": {"PATH": "/usr/bin:/bin", "PYTHONDONTWRITEBYTECODE": "1"}}
        if os.name == "posix":
            kw["preexec_fn"] = _limits
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s + 15, **kw, check=False)
    except subprocess.TimeoutExpired:
        # 死循环是学生代码的问题，不是判不了：按未通过记，并注明原因
        return "failed", {"total": 0, "failed": 0, "detail": f"超时（>{timeout_s}s），按未通过计"}
    except (OSError, subprocess.SubprocessError) as exc:
        return "undetermined", {"detail": f"沙箱启动失败：{exc}"}
    out = p.stdout or ""
    if "__PRACTICUM_RESULT__" not in out:
        return "undetermined", {"detail": f"测试框架无输出（rc={p.returncode}）：{(p.stderr or '')[-300:]}"}
    info = json.loads(out.split("__PRACTICUM_RESULT__", 1)[1].strip().splitlines()[0])
    if info.get("total", 0) == 0:
        # 一个用例都没跑起来：多半是学生文件名/函数名不对导致导入失败 → 这是学生的错，记未通过
        return "failed", {**info, "detail": "隐藏测试未能运行任何用例（检查文件名与函数名是否按任务要求）；"
                          + "; ".join(info.get("load_errors", []))[:300]}
    ok = info["failed"] == 0 and info["errors"] == 0
    return ("passed" if ok else "failed"), {**info, "detail": ""}


def grade_one(spec: PracticumSpec, entry: RosterEntry, task: TransferTask,
              sandbox: str = "docker", write: bool = True) -> GradeResult:
    res = GradeResult(sid=entry.sid, task=task.code, kp=task.kp, status="missing")
    repo = gitee.repo_dir(spec.code, entry.sid)
    if not (repo / ".git").exists():
        res.detail = "尚未同步到该生仓库（先运行 sync）"
        return res
    sha = gitee.commit_at_deadline(repo, spec.deadline)
    if not sha:
        res.detail = "截止前没有任何提交"
        return res
    res.commit = sha[:12]
    hidden = PRIVATE_DIR / "hidden_tests" / task.hidden_test
    if not hidden.exists():
        res.status, res.detail = "undetermined", f"缺少隐藏测试 {hidden.name}（私有包未放到服务器？）"
        return res
    with tempfile.TemporaryDirectory(prefix="practicum-") as tmp:
        tmpd = Path(tmp)
        if not gitee.export_tree(repo, sha, task.path, tmpd) or not (tmpd / task.path).exists():
            res.detail = f"截止时的提交里没有目录 {task.path}"
            return res
        work = tmpd / task.path
        res.ai_used = read_ai_usage(work)
        res.n_commits_on_task = len(gitee.commits_touching(repo, task.path, sha))
        shutil.copy(hidden, work / ("test_hidden_" + task.code.replace("-", "_").lower() + ".py"))
        status, info = run_tests(work, task.timeout_s, sandbox)
    res.status = status
    res.total, res.failed = int(info.get("total", 0)), int(info.get("failed", 0)) + int(info.get("errors", 0))
    res.detail = info.get("detail", "")
    res.extra = {"failed_tests": info.get("failed_tests", [])}
    if write and status in ("passed", "failed"):
        res.event_id = _record(spec, entry, task, res, sandbox)
    return res


def _record(spec: PracticumSpec, entry: RosterEntry, task: TransferTask,
            res: GradeResult, sandbox: str) -> int:
    st = state_repo.get_student_by_sid(entry.sid)
    kp = graph_repo.get_kp_by_code(task.kp)
    if not st or not kp:
        raise ValueError(f"系统里没有学生 {entry.sid} 或知识点 {task.kp}（先运行 init）")
    ref = f"practicum:{spec.code}#task:{task.code}#commit:{res.commit}"
    # 幂等：同一提交只记一次。重复判分不会让同一份证据被计两次
    from packages.core.db import get_db

    exist = get_db().query_one(
        "SELECT id FROM learning_event WHERE student_id=? AND source_ref=?", (st["id"], ref))
    if exist:
        return exist["id"]
    tr = tracker.record(
        student_id=st["id"], event_type="lab", kp_id=kp.id,
        is_correct=res.status == "passed", source="practicum", source_ref=ref,
        payload={"task": task.code, "passed": res.total - res.failed, "total": res.total,
                 "ai_used": res.ai_used, "sandbox": sandbox,
                 "n_commits_on_task": res.n_commits_on_task, "detail": res.detail[:300]},
    )
    return tr.event_id


def grade_all(spec: PracticumSpec, roster: list[RosterEntry], sandbox: str = "docker",
              only_task: str | None = None, write: bool = True) -> list[GradeResult]:
    out = []
    for e in roster:
        if e.klass != "exp" or not e.gitee_repo:
            continue
        for t in spec.tasks:
            if only_task and t.code != only_task:
                continue
            out.append(grade_one(spec, e, t, sandbox=sandbox, write=write))
    return out
