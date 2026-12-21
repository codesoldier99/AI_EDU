import unittest
from solution import make_record


class PublicTest(unittest.TestCase):
    def test_example(self):
        r = make_record("info", "启动", node="n1")
        self.assertEqual(r, {"level": "INFO", "msg": "启动", "tags": [], "node": "n1"})
