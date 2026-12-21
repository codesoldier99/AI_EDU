import unittest
from solution import common_plates, index_by_station


class PublicTest(unittest.TestCase):
    def test_example(self):
        idx = index_by_station([("闽A1", "K1"), ("闽B2", "K1"), ("闽A1", "K2")])
        self.assertEqual(idx, {"K1": ["闽A1", "闽B2"], "K2": ["闽A1"]})
        self.assertEqual(common_plates(idx, "K1", "K2"), ["闽A1"])
