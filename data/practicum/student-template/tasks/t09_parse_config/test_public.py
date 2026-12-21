import unittest
from solution import ConfigError, parse_config


class PublicTest(unittest.TestCase):
    def test_example(self):
        self.assertEqual(parse_config("# 注释\nport = 8900\nhost=0.0.0.0\n"),
                         {"port": 8900, "host": "0.0.0.0"})
