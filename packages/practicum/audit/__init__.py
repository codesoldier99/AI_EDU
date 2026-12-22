"""Work-by-Exception 教学管理审计引擎。

可被 CLI（定时/cron）与 /teacher/ API 复用。全部确定性计算，不调大模型。
"""
from .analytics import Quadrant, classify_students, kp_accuracy, pretest_posttest_baseline
from .exception_digest import build_digest, write_digest
from .git_telemetry import audit_repo, audit_repos_from_csv, detect_bulk_clusters
from .ieee_export import export_research_tables, write_research_export
from .workload import log_audit_run, workload_stats

__all__ = [
    "Quadrant",
    "audit_repo",
    "audit_repos_from_csv",
    "build_digest",
    "classify_students",
    "detect_bulk_clusters",
    "export_research_tables",
    "kp_accuracy",
    "log_audit_run",
    "pretest_posttest_baseline",
    "workload_stats",
    "write_digest",
    "write_research_export",
]
