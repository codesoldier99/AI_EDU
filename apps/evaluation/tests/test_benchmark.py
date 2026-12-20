"""压测判定避免用平均值掩盖单个写入接口超限。"""
from unittest import TestCase

from apps.evaluation.tests.benchmark import stats, summarize


class PerformanceChecks(TestCase):
    def test_percentile_includes_failed_requests(self):
        rows = [dict(ms=v, ok=v<=94) for v in range(100, 0, -1)]
        result = stats(rows)
        self.assertEqual((result["p50"], result["p95"], result["p99"], result["errors"]),
                         (50, 95, 99, 6))
        self.assertTrue(stats([dict(ms=500, ok=True)])["pass_p95"])
        self.assertFalse(stats([])["pass_p95"])

    def test_per_route_and_missing_samples(self):
        rows = [dict(round=int(k in ("tasks","page","score")), route=k,
                     ms=501 if k == "score" and n < 6 else 1, ok=True)
                for k in ("tasks","page","score","find_extra","empty","third")
                for n in range(10 if k == "third" else 100)]
        result = summarize(rows, 1, {"ok": True})
        self.assertTrue(result["main"]["pass_p95"])
        self.assertTrue(result["valid"])
        self.assertFalse(result["passed"])
        self.assertFalse(summarize(rows[1:], 1, {"ok": True})["valid"])
        self.assertFalse(summarize(rows, 1, {"ok": False})["valid"])
