"""Git 过程与防代交遥测。

检查 OWNERS.yaml / AI_USAGE.md / tests/、可选 pytest，以及真实性信号：
- author ≠ committer
- 同一秒 / 极短窗口内的密集成交簇（疑似批量代理提交）

只产出结构化发现，不改分、不写掌握度。
"""
from __future__ import annotations

import csv
import subprocess
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from packages.coursepack.loader import load_course
from packages.coursepack.schema import GitAuditRubric


@dataclass
class GitFinding:
    kind: str
    severity: str          # info / warn / escalate
    message: str
    detail: dict = field(default_factory=dict)


@dataclass
class RepoAudit:
    sid: str = ""
    repo_path: str = ""
    group_id: str = ""
    ok: bool = False
    error: str = ""
    findings: list = field(default_factory=list)
    n_commits: int = 0
    n_mismatch: int = 0
    n_bulk_clusters: int = 0
    has_owners: bool = False
    has_ai_usage: bool = False
    has_tests: bool = False
    pytest_ok: bool | None = None
    score: float = 1.0     # 1.0 干净 → 0.0 严重可疑（研究导出用）

    def to_dict(self) -> dict:
        return {
            "sid": self.sid, "repo_path": self.repo_path, "group_id": self.group_id,
            "ok": self.ok, "error": self.error, "n_commits": self.n_commits,
            "n_mismatch": self.n_mismatch, "n_bulk_clusters": self.n_bulk_clusters,
            "has_owners": self.has_owners, "has_ai_usage": self.has_ai_usage,
            "has_tests": self.has_tests, "pytest_ok": self.pytest_ok,
            "score": self.score,
            "findings": [{"kind": f.kind, "severity": f.severity,
                          "message": f.message, "detail": f.detail}
                         for f in self.findings],
        }


def _git(repo: Path, *args: str) -> str:
    r = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True, text=True, timeout=60,
    )
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "git failed").strip()[:300])
    return r.stdout


def _parse_iso(ts: str) -> datetime | None:
    ts = (ts or "").strip()
    if not ts:
        return None
    # git %cI / %aI
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def list_commits(repo: Path, limit: int = 500) -> list[dict]:
    """返回 [{sha, author_name, author_email, author_date, committer_*, subject}]"""
    fmt = "%H%x09%an%x09%ae%x09%aI%x09%cn%x09%ce%x09%cI%x09%s"
    try:
        out = _git(repo, "log", f"--max-count={limit}", f"--format={fmt}")
    except RuntimeError:
        return []
    rows = []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) < 8:
            continue
        rows.append({
            "sha": parts[0],
            "author_name": parts[1], "author_email": parts[2], "author_date": parts[3],
            "committer_name": parts[4], "committer_email": parts[5],
            "committer_date": parts[6], "subject": parts[7],
        })
    return rows


def detect_author_committer_mismatch(commits: list[dict]) -> list[GitFinding]:
    findings = []
    for c in commits:
        a = (c.get("author_email") or "").lower().strip()
        m = (c.get("committer_email") or "").lower().strip()
        an = (c.get("author_name") or "").strip()
        cn = (c.get("committer_name") or "").strip()
        if a and m and a != m:
            findings.append(GitFinding(
                kind="author_committer_mismatch",
                severity="warn",
                message=f"提交 {c['sha'][:10]} author≠committer（{an} <{a}> vs {cn} <{m}>）",
                detail={"sha": c["sha"], "author_email": a, "committer_email": m,
                        "author_date": c.get("author_date"),
                        "committer_date": c.get("committer_date")},
            ))
        elif an and cn and an != cn and (not a or not m or a == m):
            # 邮箱相同但名字不同：也记一笔 info
            findings.append(GitFinding(
                kind="author_committer_name_mismatch",
                severity="info",
                message=f"提交 {c['sha'][:10]} 作者名≠提交者名（{an} vs {cn}）",
                detail={"sha": c["sha"], "author_name": an, "committer_name": cn},
            ))
    return findings


def detect_bulk_clusters(commits: list[dict], *, window_seconds: int = 3,
                         threshold: int = 5,
                         same_second_max: int = 4) -> list[GitFinding]:
    """密集成交簇：同一秒过多，或滑动窗口内提交数 ≥ 阈值。"""
    timed: list[tuple[datetime, dict]] = []
    for c in commits:
        dt = _parse_iso(c.get("committer_date") or c.get("author_date") or "")
        if dt:
            timed.append((dt, c))
    timed.sort(key=lambda x: x[0])
    findings: list[GitFinding] = []

    # 同一秒
    from collections import defaultdict
    by_sec: dict[str, list] = defaultdict(list)
    for dt, c in timed:
        by_sec[dt.strftime("%Y-%m-%dT%H:%M:%S")].append(c)
    for sec, cs in by_sec.items():
        if len(cs) >= same_second_max:
            findings.append(GitFinding(
                kind="same_second_cluster",
                severity="escalate" if len(cs) >= same_second_max + 2 else "warn",
                message=f"{sec} 同一秒内 {len(cs)} 次提交，疑似批量代理提交",
                detail={"second": sec, "n": len(cs),
                        "shas": [x["sha"][:10] for x in cs[:20]]},
            ))

    # 滑动窗口
    if window_seconds >= 1 and threshold >= 2:
        j = 0
        for i in range(len(timed)):
            while j < len(timed) and (timed[j][0] - timed[i][0]).total_seconds() <= window_seconds:
                j += 1
            n = j - i
            if n >= threshold:
                start, end = timed[i][0], timed[j - 1][0]
                findings.append(GitFinding(
                    kind="bulk_commit_window",
                    severity="escalate" if n >= threshold + 3 else "warn",
                    message=(f"{start.isoformat()}–{end.isoformat()} "
                             f"{window_seconds}s 窗口内 {n} 次提交"),
                    detail={"n": n, "window_seconds": window_seconds,
                            "shas": [timed[k][1]["sha"][:10] for k in range(i, j)][:20]},
                ))
                # 跳过重叠窗口，避免同一簇刷屏
                i_next = j - 1
                # 手动推进外层：用 while 重写更清晰，这里 break 用标记
                # 简化：只报每个起点一次，用 set 去重 message 前缀
    # 去重：同 kind+message 只留一条
    seen = set()
    uniq = []
    for f in findings:
        key = (f.kind, f.message)
        if key in seen:
            continue
        seen.add(key)
        uniq.append(f)
    return uniq


def _file_exists(repo: Path, rel: str) -> bool:
    return (repo / rel).exists()


def _read_text(repo: Path, rel: str) -> str:
    p = repo / rel
    if not p.exists():
        return ""
    try:
        return p.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return p.read_text(encoding="utf-8-sig", errors="replace")


def parse_owners(repo: Path) -> list[str]:
    """粗读 OWNERS.yaml：收集 name/sid/github 类字段。"""
    import yaml
    for name in ("OWNERS.yaml", "OWNERS.yml", "owners.yaml"):
        raw = _read_text(repo, name)
        if not raw:
            continue
        try:
            data = yaml.safe_load(raw) or {}
        except Exception:
            return ["<parse_error>"]
        owners = data.get("owners") or data.get("members") or data.get("students") or []
        if isinstance(owners, dict):
            owners = list(owners.keys())
        out = []
        for o in owners:
            if isinstance(o, dict):
                out.append(str(o.get("sid") or o.get("name") or o.get("id") or o))
            else:
                out.append(str(o))
        return out
    return []


def audit_repo(repo_path: str | Path, *, sid: str = "", group_id: str = "",
               rubric: GitAuditRubric | None = None,
               run_pytest: bool = False) -> RepoAudit:
    repo = Path(repo_path)
    rubric = rubric or GitAuditRubric()
    res = RepoAudit(sid=sid, repo_path=str(repo), group_id=group_id)
    if not repo.exists():
        res.error = "仓库路径不存在"
        res.score = 0.0
        return res
    if not (repo / ".git").exists():
        res.error = "不是 git 仓库"
        res.score = 0.0
        return res

    res.ok = True
    commits = list_commits(repo)
    res.n_commits = len(commits)

    # 过程文件
    res.has_owners = any(_file_exists(repo, n) for n in (
        "OWNERS.yaml", "OWNERS.yml", "owners.yaml"))
    res.has_ai_usage = any(
        p.name.upper().startswith("AI_USAGE") for p in repo.rglob("AI_USAGE.md"))
    if not res.has_ai_usage:
        res.has_ai_usage = (repo / "AI_USAGE.md").exists()
    res.has_tests = (repo / "tests").is_dir() or any(repo.rglob("test_*.py"))

    if rubric.require_owners and not res.has_owners:
        res.findings.append(GitFinding(
            "missing_owners", "warn", "缺少 OWNERS.yaml（小组归属不清晰）"))
    if rubric.require_ai_usage and not res.has_ai_usage:
        res.findings.append(GitFinding(
            "missing_ai_usage", "warn", "缺少 AI_USAGE.md（无法核对 AI 使用声明）"))
    if rubric.require_tests and not res.has_tests:
        res.findings.append(GitFinding(
            "missing_tests", "info", "未发现 tests/ 或 test_*.py"))

    owners = parse_owners(repo) if res.has_owners else []
    if owners and len(owners) > rubric.max_group_size:
        res.findings.append(GitFinding(
            "group_too_large", "escalate",
            f"OWNERS 列出 {len(owners)} 人，超过 max_group_size={rubric.max_group_size}",
            {"owners": owners, "max_group_size": rubric.max_group_size},
        ))

    # 真实性遥测
    ac = rubric.anti_cheat
    mismatches = detect_author_committer_mismatch(commits) if ac.author_committer_mismatch_warn else []
    res.n_mismatch = sum(1 for f in mismatches if f.kind == "author_committer_mismatch")
    res.findings.extend(mismatches)

    clusters = detect_bulk_clusters(
        commits,
        window_seconds=ac.bulk_commit_window_seconds,
        threshold=ac.bulk_commit_threshold,
        same_second_max=ac.max_same_second_cluster,
    )
    res.n_bulk_clusters = len(clusters)
    res.findings.extend(clusters)

    if run_pytest and res.has_tests:
        try:
            r = subprocess.run(
                ["python3", "-m", "pytest", "-q", "--tb=no"],
                cwd=str(repo), capture_output=True, text=True, timeout=120,
            )
            res.pytest_ok = r.returncode == 0
            if r.returncode != 0:
                res.findings.append(GitFinding(
                    "pytest_failed", "info",
                    "pytest 未通过（仅作过程信号，不自动改掌握度）",
                    {"exit": r.returncode, "tail": (r.stdout or "")[-200:]},
                ))
        except Exception as exc:
            res.pytest_ok = None
            res.findings.append(GitFinding(
                "pytest_undetermined", "info", f"pytest 未能执行：{exc}"))

    # 研究用遥测分：从 1.0 扣
    score = 1.0
    score -= 0.15 * min(res.n_mismatch, 4)
    score -= 0.2 * min(res.n_bulk_clusters, 3)
    if rubric.require_owners and not res.has_owners:
        score -= 0.1
    if rubric.require_ai_usage and not res.has_ai_usage:
        score -= 0.1
    res.score = round(max(0.0, min(1.0, score)), 3)
    return res


def audit_repos_from_csv(csv_path: str | Path, *, course_code: str | None = None,
                         run_pytest: bool = False) -> list[RepoAudit]:
    """CSV 列：sid,repo_path[,group_id]。也接受 YAML 列表。"""
    path = Path(csv_path)
    rubric = None
    try:
        pkg = load_course(course_code or "PY-WEEK-2026W52")
        rubric = pkg.git_audit
    except FileNotFoundError:
        rubric = GitAuditRubric()

    rows = []
    if path.suffix.lower() in (".yaml", ".yml"):
        import yaml
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        rows = data.get("repos") or data.get("students") or []
    else:
        with open(path, encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            rows = list(reader)

    out = []
    for r in rows:
        if isinstance(r, dict):
            sid = str(r.get("sid") or r.get("student_id") or "").strip()
            repo = str(r.get("repo_path") or r.get("path") or r.get("repo") or "").strip()
            gid = str(r.get("group_id") or r.get("group") or "").strip()
        else:
            continue
        if not repo:
            continue
        out.append(audit_repo(repo, sid=sid, group_id=gid, rubric=rubric,
                              run_pytest=run_pytest))
    return out
