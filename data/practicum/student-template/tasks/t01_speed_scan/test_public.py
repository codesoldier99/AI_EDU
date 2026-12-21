import unittest
from solution import scan_speeds


class PublicTest(unittest.TestCase):
    def test_example(self):
        self.assertEqual(scan_speeds([50, 65, 80], 60),
                         {"normal": 1, "over": 1, "severe": 1, "error_at": None})
