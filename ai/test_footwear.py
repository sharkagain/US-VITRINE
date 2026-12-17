"""Run with python -m unittest ai.test_footwear using the AI worker requirements."""
import unittest

import numpy as np
from PIL import Image

from ai.footwear import closed_footwear


class ClosedFootwearTest(unittest.TestCase):
    def setUp(self):
        self.guide = Image.new("RGB", (200, 200), "#888888")
        self.prediction = np.zeros((200, 200), dtype=np.float32)
        self.prediction[60:140, 25:175] = 1

    def test_fill_small_internal_drop(self):
        self.prediction[80:100, 80:100] = 0
        mask = closed_footwear(self.guide, self.prediction)
        self.assertEqual(mask.getpixel((90, 90)), 255)
        self.assertEqual(mask.getpixel((10, 10)), 0)

    def test_reject_ambiguous(self):
        for region in [(0, 40, 0, 40), (60, 140, 0, 30), (65, 130, 55, 145)]:
            y, yy, x, xx = region
            prediction = self.prediction.copy()
            prediction[y:yy, x:xx] = 1 if x == 0 else 0
            self.assertIsNone(closed_footwear(self.guide, prediction))

    def test_reject_no_signal(self):
        for fill in [0, 1, np.nan]:
            self.prediction.fill(fill)
            self.assertIsNone(closed_footwear(self.guide, self.prediction))
