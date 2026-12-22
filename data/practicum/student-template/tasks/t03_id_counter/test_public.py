import unittest
from solution import make_counter


class PublicTest(unittest.TestCase):
    def test_example(self):
        nxt, peek = make_counter()
        self.assertEqual((nxt(), nxt(), peek()), (0, 1, 2))
