import unittest
from solution import batched


class PublicTest(unittest.TestCase):
    def test_example(self):
        self.assertEqual(list(batched([1, 2, 3, 4, 5], 2)), [[1, 2], [3, 4], [5]])
