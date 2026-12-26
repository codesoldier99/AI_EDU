"""用无身份的逐次请求 CSV 核对每次压测，保留超时或超标的历史结果。"""
import csv
import hashlib
import json
import sys
from pathlib import Path

from .benchmark import summarize


def verify(folder):
    report = json.loads((folder / "summary.json").read_text(encoding="utf-8"))
    raw = folder / "requests.csv"
    if hashlib.sha256(raw.read_bytes()).hexdigest() != report["csv_sha256"]:
        raise ValueError(f"{folder.name} CSV has changed")
    with raw.open(encoding="utf-8", newline="") as f:
        rows = [dict(round=int(row["round"]), route=row["route"], seq=int(row["seq"]),
                     ms=float(row["ms"]), ok=(row["ok"] == "True"
                     and row["status"] == "200" and not row["error"])) for row in csv.DictReader(f)]
    if len(set((r["round"], r["route"], r["seq"]) for r in rows)) != len(rows):
        raise ValueError(f"{folder.name} repeated request")
    checks = summarize(rows, report["rounds"], report["db"])
    for field, computed in checks.items():
        if report[field] != computed:
            raise ValueError(f"{folder.name} mismatch in {field}")
    # 原临时库已释放。这里只能核对导出的计数及内部一致性。
    db = report["db"]
    if checks["valid"] and not (
        db["scores"] == db["expected_scores"] == db["score_audits"] == report["rounds"]*110
        and db["third"] == report["rounds"]*10 and db["states"] == {"pending": report["versions"]}
        and not any(db[k] for k in ("duplicates", "invalid", "unexpected", "missing"))
    ):
        raise ValueError(f"{folder.name} inconsistent database counters")
    return report


if __name__ == "__main__":
    root = Path(sys.argv[1] if len(sys.argv) > 1 else "docs/ai-edu-03/output/perf")
    folders = [root] if (root/"summary.json").exists() else sorted(p for p in root.iterdir() if p.is_dir())
    if not folders:
        raise SystemExit("No benchmark results found")
    total = 0
    for folder in folders:
        summary = verify(folder)
        total += summary["all_requests"]
        print(folder.name, "checked", "P95 OK" if summary["passed"] else "P95 or validation failed")
    print(len(folders), "reports verified,", total, "requests")
