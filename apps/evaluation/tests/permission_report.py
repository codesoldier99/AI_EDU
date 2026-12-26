"""在临时数据库重放权限测试，成功后仅导出测试身份及状态码。"""
import csv
from pathlib import Path
import unittest

from .test_workflow import Workflow


if __name__ == "__main__":
    test = Workflow("test_unauthorized_roles")
    result = unittest.TextTestRunner(verbosity=2).run(test)
    if not result.wasSuccessful():
        raise SystemExit(1)
    path = Path(__file__).resolve().parents[3]/"docs/ai-edu-03/output/quality/permissions.csv"
    path.parent.mkdir(exist_ok=True,parents=True)
    with path.open("w",encoding="utf-8-sig",newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["请求方法","测试路由","演示账号","预期状态码","实际状态码"])
        writer.writerows(test.matrix)
    print(len(test.matrix), "checks passed")
