import unittest
from PIL import Image, ImageDraw

from white_studio import white_studio_mask


class WhiteStudioTest(unittest.TestCase):
    def setUp(self):
        self.image = Image.new("RGB", (192, 144), (255, 255, 255))
        self.draw = ImageDraw.Draw(self.image)

    def test_keep_pale_material_inside_closed_shape(self):
        self.draw.rectangle((32, 30, 159, 108), fill=(54, 95, 160))
        self.draw.rectangle((36, 90, 155, 103), fill=(239, 238, 237))
        mask = white_studio_mask(self.image)
        self.assertIsNotNone(mask)
        self.assertEqual(mask.getpixel((90, 96)), 255)
        self.assertEqual(mask.getpixel((90, 120)), 0)

    def test_exact_white_opening_abstains(self):
        self.draw.rectangle((32, 30, 159, 108), fill=(54, 95, 160))
        self.draw.rectangle((70, 50, 123, 80), fill=(255, 255, 255))
        self.assertIsNone(white_studio_mask(self.image))

    def test_clipped_and_disconnected_items_abstain(self):
        self.draw.rectangle((0, 40, 100, 103), fill=(54, 95, 160))
        self.assertIsNone(white_studio_mask(self.image))
        self.draw.rectangle((0, 0, 191, 143), fill="white")
        self.draw.rectangle((24, 35, 75, 96), fill=(54, 95, 160))
        self.draw.rectangle((96, 35, 149, 96), fill=(54, 95, 160))
        self.assertIsNone(white_studio_mask(self.image))

    def test_white_item_and_nonflat_border_abstain(self):
        self.draw.rectangle((32, 30, 159, 108), fill=(240, 240, 240))
        self.assertIsNone(white_studio_mask(self.image))
        self.draw.rectangle((32, 30, 159, 108), fill=(54, 95, 160))
        self.draw.rectangle((0, 0, 191, 9), fill=(232, 212, 202))
        self.assertIsNone(white_studio_mask(self.image))


if __name__ == "__main__":
    unittest.main()
