import unittest
from solution import ParkingLot


class PublicTest(unittest.TestCase):
    def test_example(self):
        lot = ParkingLot(1)
        self.assertTrue(lot.enter("闽A1"))
        self.assertFalse(lot.enter("闽B2"))
        self.assertEqual(lot.available(), 0)
