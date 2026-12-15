"""Synthetic geometry/mask tests. Not evidence of real garment segmentation quality."""
import unittest
import numpy as np
from PIL import Image
from ai.matte import letterbox,enclosed_repairs,refine,box_mean
class MatteTests(unittest.TestCase):
 def test_letterbox_preserves_portrait_geometry(self):
  image=Image.new('RGB',(100,200),'white');canvas,box=letterbox(image)
  self.assertEqual(canvas.size,(320,320));self.assertEqual(box,(80,0,240,320));canvas.close();image.close()
 def test_restores_dark_internal_patch_but_not_white_background_opening(self):
  p=np.zeros((80,80),dtype=np.float32);p[10:70,15:65]=1;p[30:35,30:35]=0;p[45:50,30:35]=0
  rgb=np.full((80,80,3),255,dtype=np.uint8);rgb[10:70,15:65]=120;rgb[30:35,30:35]=0;rgb[45:50,30:35]=255
  result,n=enclosed_repairs(p,rgb);self.assertEqual(n,25);self.assertTrue(np.all(result[30:35,30:35]==1));self.assertTrue(np.all(result[45:50,30:35]==0));self.assertEqual(result[0,0],0)
 def test_constant_mask_warns_and_preserves_original(self):
  im=Image.new('RGB',(100,150),'white');mask,warnings=refine(im,np.ones((320,320),dtype=np.float32),(0,0,320,320));self.assertIn('mask_uncertain',warnings);self.assertEqual(mask.getextrema(),(255,255));mask.close();im.close()
 def test_box_mean_is_precise_at_both_ends(self):
  value=np.full((768,768),.731,dtype=np.float32);result=box_mean(value,3);self.assertLess(float(np.max(np.abs(result-value))),.00001)
if __name__=='__main__':unittest.main()
