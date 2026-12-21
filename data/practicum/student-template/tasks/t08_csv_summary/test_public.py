import os
import tempfile
import unittest
from solution import summarize


class PublicTest(unittest.TestCase):
    def test_example(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "a.csv")
            with open(p, "w", encoding="utf-8") as f:
                f.write("路段,车流量\n五四路,120\n五四路,30\n")
            self.assertEqual(summarize(p), {"五四路": 150})
