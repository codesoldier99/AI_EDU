import unittest
from solution import moving_average, rotate


class PublicTest(unittest.TestCase):
    def test_example(self):
        self.assertEqual(moving_average([1, 2, 3, 4], 2), [1.5, 2.5, 3.5])
        self.assertEqual(rotate([1, 2, 3, 4], 1), [4, 1, 2, 3])
