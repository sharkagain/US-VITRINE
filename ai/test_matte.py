"""Synthetic geometry/mask tests. Not evidence of real garment segmentation quality."""
import unittest
import numpy as np
from PIL import Image
from ai.matte import letterbox,enclosed_repairs,refine,box_mean,edge_details,supports_normalized_size
class MatteTests(unittest.TestCase):
 def test_letterbox_preserves_portrait_geometry(self):
  image=Image.new('RGB',(100,200),'white');canvas,box=letterbox(image)
  self.assertEqual(canvas.size,(320,320));self.assertEqual(box,(80,0,240,320));canvas.close();image.close()
 def test_restores_dark_internal_patch_but_not_white_background_opening(self):
  p=np.zeros((80,80),dtype=np.float32);p[10:70,15:65]=1;p[30:35,30:35]=0;p[45:50,30:35]=0
  rgb=np.full((80,80,3),255,dtype=np.uint8);rgb[10:70,15:65]=120;rgb[30:35,30:35]=0;rgb[45:50,30:35]=255
  result,n=enclosed_repairs(p,rgb);self.assertEqual(n,25);self.assertTrue(np.all(result[30:35,30:35]==1));self.assertTrue(np.all(result[45:50,30:35]==0));self.assertEqual(result[0,0],0)
 def test_constant_mask_warns_and_preserves_original(self):
  im=Image.new('RGB',(100,150),'white');mask,warnings=refine(im,np.ones((320,320),dtype=np.float32),(0,0,320,320));self.assertIn('mask_uncertain',warnings);self.assertIn('mask_review_required',warnings);self.assertEqual(mask.getextrema(),(255,255));mask.close();im.close()
 def test_box_mean_is_precise_at_both_ends(self):
  value=np.full((768,768),.731,dtype=np.float32);result=box_mean(value,3);self.assertLess(float(np.max(np.abs(result-value))),.00001)


def canvas(bg=244, foreground=80):
    rgb = np.full((320, 320, 3), bg, np.uint8)
    rgb[82:240, 85:235] = foreground
    scores = np.zeros((320, 320), np.float32)
    scores[82:240, 85:235] = 1.
    return rgb, scores


def result(rgb, scores, cleanup=1.):
    with Image.fromarray(rgb) as source:
        alpha, warnings = refine(source, scores, (0, 0, 320, 320), cleanup)
        with alpha:
            return np.array(alpha, np.float32) / 255, warnings


class DetailTests(unittest.TestCase):
    def test_isolated_patch_and_small_edge_detail_but_not_remote_speckle(self):
        rgb, alpha = canvas()
        rgb[129:143, 111:129] = (32, 54, 29)
        alpha[129:143, 111:129] = .04
        rgb[111:129, 83:85] = (32, 54, 29)
        alpha[111:129, 83:85] = .22
        rgb[88:96, 182:189] = 244
        alpha[88:96, 182:189] = 0
        rgb[24:31, 24:31] = 18
        alpha[24:31, 24:31] = .10
        refined, warnings = result(rgb, alpha)
        self.assertIn('interior_repaired', warnings)
        self.assertGreater(refined[132:140, 115:125].mean(), .94)
        self.assertGreater(refined[113:127, 83:85].mean(), .59)
        self.assertLess(refined[90:94, 184:187].mean(), .05)
        self.assertLess(refined[25:30, 25:30].mean(), .15)

    def test_thin_lace_and_strap_survive_but_similar_model_halo_does_not(self):
        rgb, alpha = canvas()
        rgb[110:181, 81:85] = 44
        alpha[110:181, 81:85] = .31
        rgb[101:112, 78:81] = 72
        alpha[101:112, 78:81] = .40
        alpha[106:183, 75:78] = .31
        refined, _ = result(rgb, alpha)
        self.assertGreater(refined[115:170, 81:83].mean(), .55)
        self.assertLess(refined[106:183, 75:78].mean(), .25)
        self.assertLess(refined[:45, :45].max(), .022)

    def test_does_not_promote_detached_dark_fleck_across_blank_gap(self):
        rgb, alpha = canvas()
        rgb[106:110, 80:83] = 30
        alpha[106:110, 80:83] = .35
        _, floor, _ = edge_details(alpha, rgb)
        self.assertEqual(floor[106:110, 80:83].max(), 0.)
        refined, _ = result(rgb, alpha, .4)
        self.assertLess(refined[106:110, 80:83].mean(), .40)

    def test_two_tone_and_diagonally_open_holes_do_not_fill(self):
        rgb, alpha = canvas()
        rgb[:, :70] = 85
        rgb[135:158, 132:152] = 85
        alpha[135:158, 132:152] = 0
        refined, warnings = result(rgb, alpha)
        self.assertNotIn('interior_repaired', warnings)
        self.assertLess(refined[140:150, 138:148].mean(), .05)

        rgb, alpha = canvas()
        rgb[91:104, 100:112] = 41
        alpha[91:104, 100:112] = 0
        for i in range(13):
            rgb[81 + i, 90 + i] = 41
            alpha[81 + i, 90 + i] = 0
        refined, warnings = result(rgb, alpha)
        self.assertNotIn('interior_repaired', warnings)
        self.assertLess(refined[94:101, 103:109].mean(), .08)

    def test_tiny_subject_marks_review_without_inventing_a_large_cutout(self):
        rgb, alpha = canvas()
        alpha[:] = 0
        alpha[105:117, 110:130] = 1
        refined, warnings = result(rgb, alpha)
        self.assertIn('mask_review_required', warnings)
        self.assertEqual(refined.min(), 1.)  # Reject invisible result, retain original.

    def test_white_on_light_keeps_model_evidence_and_no_unbounded_growth(self):
        rgb, alpha = canvas(bg=239, foreground=252)
        alpha[105:215, 83:86] = .52
        without, _ = result(rgb, alpha, .0)
        cleaned, _ = result(rgb, alpha, 1.)
        self.assertGreater(cleaned[120:200, 84:86].mean(), .32)
        self.assertLess((without - cleaned)[120:200, 84:86].mean(), .15)
        self.assertGreater(cleaned[110:180, 95:180].min(), .95)
        rgb, alpha = canvas()
        rgb[77:245, 80:240] = 65
        weak = (rgb[:, :, 0] == 65) & (alpha == 0)
        alpha[weak] = .33
        _, floor, count = edge_details(alpha, rgb)
        self.assertGreater(count, 100)
        self.assertLessEqual(count, 512)
        self.assertEqual(int(np.count_nonzero(floor)), count)

class InputSizeTests(unittest.TestCase):
    def test_normalized_image_size_boundary(self):
        for size in [(3200, 3200), (2400, 3200), (3200, 1)]:
            with self.subTest(size=size):
                self.assertTrue(supports_normalized_size(*size))
        for size in [(3201, 3200), (4000, 4000), (500, 3201), (0, 100)]:
            with self.subTest(size=size):
                self.assertFalse(supports_normalized_size(*size))



class OpenBackdropTests(unittest.TestCase):
    def test_removes_open_tapered_sleeve_space_but_keeps_white_print_and_cuffs(self):
        from ai.matte import clear_open_backdrop
        h=w=240
        rgb=np.full((h,w,3),250,np.uint8)
        mask=np.zeros((h,w),np.float32)
        rgb[50:190,38:204]=58
        mask[50:190,38:204]=1
        for y in range(104,190):
            rgb[y, 83-(y-104)//4:86, :]=250
        rgb[76:90,104:136]=250
        rgb[176:190,46:58]=250
        corrected,n=clear_open_backdrop(mask,rgb)
        self.assertGreater(n,450)
        self.assertEqual(corrected[150,81],0.)
        self.assertEqual(corrected[82,116],1.)
        self.assertEqual(corrected[185,51],1.)
        self.assertEqual(corrected[140,98],1.)


class GarmentGapTests(unittest.TestCase):
    def test_stripes_opaque_lower_bridge_and_repeated_cleanup(self):
        from ai.matte import clear_open_backdrop
        rgb=np.full((320,320,3),249,np.uint8)
        a=np.zeros((320,320),np.float32)
        a[25:308,19:301]=1
        rgb[25:295,19:301]=35
        rgb[65:77,19:301]=249
        rgb[108:118,95:215]=249
        rgb[244:256,110:208]=249
        for y in range(165,295):
            wide = 3 + (y-165)//4
            rgb[y,85-wide:85]=249
            rgb[y,235:235+wide]=249
        rgb[295:308,19:50]=35
        rgb[295:308,270:301]=35
        out,n=clear_open_backdrop(a,rgb)
        self.assertGreater(n,6500)
        self.assertTrue(np.all(out[300,60:260]==0))
        self.assertTrue(np.all(out[230,72:84]==0))
        self.assertEqual(out[273,250],0)
        for y,x in [(70,25),(110,130),(249,191),(290,152),(301,23),(301,291)]:
            self.assertEqual(out[y,x],1)
        repeated,again=clear_open_backdrop(out,rgb)
        self.assertEqual(again,0)
        np.testing.assert_array_equal(out,repeated)

    def test_closed_white_panel_is_not_a_gap_even_with_a_side_exit(self):
        from ai.matte import clear_open_backdrop
        rgb,a=canvas(bg=250,foreground=39)
        for y in range(123,226):
            rgb[y,155-(y-123)//4:158]=250
        rgb[135:145,85:157]=250
        result,n=clear_open_backdrop(a,rgb)
        self.assertEqual(n,0)
        np.testing.assert_array_equal(result,a)

    def test_low_alpha_haze_between_dark_sleeves_preserves_tie_and_closed_print(self):
        from ai.matte import trim_gap_haze
        gray=np.ones((240,240),np.float32)
        a=np.zeros_like(gray)
        gray[20:205,30:210]=.16
        a[20:205,30:210]=1.
        for left in [49,119,166]:
            gray[115:205,left:left+10]=1.
            a[115:205,left:left+10]=.31
        a[172:180,119:129]=1.
        gray[172:180,119:129]=.23
        a[115:205,166:176]=.98
        self.assertGreater(trim_gap_haze(a,gray),500)
        self.assertEqual(a[134,51],0.)
        self.assertGreater(a[148,124],.3)
        self.assertEqual(a[174,125],1.)
        self.assertGreater(a[150,168],.95)

    def test_curved_sleeve_pair_with_a_high_confidence_bridge(self):
        from ai.matte import trim_gap_haze
        gray=np.ones((320,320),np.float32)
        a=np.zeros_like(gray)
        gray[20:250,15:305]=.2
        a[20:250,15:305]=1.
        for y in range(121,250):
            turn=(y-121)//6
            gray[y,64-turn:70-turn]=1
            gray[y,250+turn:256+turn]=1
        gray[121:250,150:155]=1
        self.assertGreater(trim_gap_haze(a,gray),1000)
        self.assertEqual(a[151,257],0)
        self.assertEqual(a[151,61],0)
        self.assertEqual(a[151,152],1)
        self.assertEqual(a[151,262],1)

    def test_long_bent_exterior_channel_stays_open(self):
        from ai.matte import exterior_low
        mask=np.zeros((320,320),bool)
        mask[:270,75]=True
        mask[269,75:210]=True
        mask[170:270,209]=True
        mask[100:120,121:129]=True
        reached=exterior_low(mask)
        self.assertTrue(reached[171,209])
        self.assertFalse(reached[106,123])


if __name__ == "__main__":
    unittest.main()
