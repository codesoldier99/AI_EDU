import unittest
from solution import clean_readings


class PublicTest(unittest.TestCase):
    def test_example(self):
        rows = [{"id": "s1", "value": "3.5"}, {"id": "s2", "value": "N/A"}]
        self.assertEqual(clean_readings(rows), {"s1": 3.5})
