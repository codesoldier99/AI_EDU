"""按名单拉取学生在 Gitee 上的私有仓库。

身份关联只认名单（学号 -> owner/repo），**不看提交者邮箱**：
邮箱猜学号会记错人（CLAUDE.md §11「映射不到就跳过，宁可少记不能记错人」）。

鉴权：教师在 Gitee 生成私人令牌，放进环境变量 GITEE_USER / GITEE_TOKEN。
令牌只经 http.extraHeader 临时传给 git，**不写进 .git/config、不出现在命令行回显里**。

截止时刻：判分一律取「截止时刻之前的最后一次提交」，迟交的提交拉得到但不计分，
判分记录里写明所用提交的哈希——第三方拿同一个哈希能复现同一个结果。
"""
from __future__ import annotations

import base64
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .config import WORK_DIR, RosterEntry

GITEE_HOST = "https://gitee.com"


@dataclass
class SyncResult:
    sid: str
    repo: str
    ok: bool
    head: str = ""
    n_commits: int = 0
    last_commit_at: str = ""
    error: str = ""


def repo_dir(practicum_code: str, sid: str) -> Path:
    return WORK_DIR / practicum_code / "repos" / sid


def _auth_args() -> list[str]:
    user, token = os.environ.get("GITEE_USER", ""), os.environ.get("GITEE_TOKEN", "")
    if not (user and token):
        return []
    basic = base64.b64encode(f"{user}:{token}".encode()).decode()
    return ["-c", f"http.extraHeader=Authorization: Basic {basic}"]


def _git(args: list[str], cwd: Path | None = None, timeout: int = 120) -> subprocess.CompletedProcess:
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")   # 鉴权失败直接报错，不挂起等输入
    return subprocess.run(["git", *_auth_args(), *args], cwd=cwd, capture_output=True,
                          text=True, timeout=timeout, env=env, check=False)


def _scrub(msg: str) -> str:
    """错误信息里不许出现令牌。"""
    tok = os.environ.get("GITEE_TOKEN", "")
    return msg.replace(tok, "***") if tok else msg


def sync_one(practicum_code: str, entry: RosterEntry) -> SyncResult:
    if not entry.gitee_repo:
        return SyncResult(entry.sid, "", False, error="名单里没有 gitee_repo")
    d = repo_dir(practicum_code, entry.sid)
    url = f"{GITEE_HOST}/{entry.gitee_repo}.git"
    try:
        if (d / ".git").exists():
            r = _git(["fetch", "--prune", "origin"], cwd=d)
            if r.returncode == 0:
                r = _git(["reset", "--hard", "origin/HEAD"], cwd=d)
                if r.returncode != 0:     # 有的仓库 origin/HEAD 未设置，退回 master/main
                    for br in ("master", "main"):
                        r = _git(["reset", "--hard", f"origin/{br}"], cwd=d)
                        if r.returncode == 0:
                            break
        else:
            d.parent.mkdir(parents=True, exist_ok=True)
            r = _git(["clone", "--quiet", url, str(d)])
        if r.returncode != 0:
            return SyncResult(entry.sid, entry.gitee_repo, False, error=_scrub(r.stderr.strip())[:300])
    except subprocess.TimeoutExpired:
        return SyncResult(entry.sid, entry.gitee_repo, False, error="git 超时")
    head = _git(["rev-parse", "HEAD"], cwd=d).stdout.strip()
    log = _git(["log", "--pretty=%H|%aI"], cwd=d).stdout.strip().splitlines()
    return SyncResult(entry.sid, entry.gitee_repo, True, head=head[:12], n_commits=len(log),
                      last_commit_at=log[0].split("|")[1] if log else "")


def commit_at_deadline(repo: Path, deadline_iso: str) -> str | None:
    """截止时刻之前的最后一次提交；没有则 None（视为未提交）。

    用提交者时间（%cI）而非作者时间：作者时间可以随意改写，提交者时间至少要重写历史才能改。
    推送到 Gitee 的时间无法从 git 本身得到，因此教师端应在截止时刻当场跑一次 sync，
    sync 日志里的 HEAD 就是截止时的快照（见教师指导书）。
    """
    r = _git(["rev-list", "-1", f"--before={deadline_iso}", "HEAD"], cwd=repo)
    sha = r.stdout.strip()
    return sha or None


def commits_touching(repo: Path, path: str, until_sha: str) -> list[dict]:
    """某任务目录的提交轨迹：次数与时间分布，供教师判断是否"一次性整块提交"。"""
    r = _git(["log", "--pretty=%H|%cI", until_sha, "--", path], cwd=repo)
    out = []
    for line in r.stdout.strip().splitlines():
        h, at = line.split("|", 1)
        out.append({"sha": h[:12], "at": at})
    return out


def export_tree(repo: Path, sha: str, path: str, dest: Path) -> bool:
    """把某次提交里的任务目录原样导出到 dest（不碰工作区，判分可复现）。"""
    dest.mkdir(parents=True, exist_ok=True)
    arch = subprocess.run(["git", "-C", str(repo), "archive", sha, path],
                          capture_output=True, timeout=60, check=False)
    if arch.returncode != 0 or not arch.stdout:
        return False
    untar = subprocess.run(["tar", "-x", "-C", str(dest)], input=arch.stdout,
                           capture_output=True, timeout=60, check=False)
    return untar.returncode == 0
