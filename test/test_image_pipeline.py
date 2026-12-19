import os
import sys
import tempfile
import unittest

import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import image_pipeline as ip  # noqa: E402


def synthetic_background(width=1280, height=800):
    """A smooth dusk gradient with faint texture: a fair inpainting baseline."""
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    r = 34 + 70 * xx / width + 25 * yy / height
    g = 48 + 38 * xx / width + 48 * yy / height
    b = 82 + 22 * xx / width + 58 * yy / height
    base = np.dstack([r, g, b]).clip(0, 255).astype(np.uint8)
    # Very mild deterministic grain, like a compressed photo.
    rng = np.random.RandomState(7)
    grain = rng.normal(0, 1.5, (height, width, 3))
    return np.clip(base.astype(np.float32) + grain, 0, 255).astype(np.uint8)


def add_watermark(rgb, text="XIAOHONGSHU 123456", origin=(845, 725)):
    over = rgb.copy()
    cv2.putText(over, text, origin, cv2.FONT_HERSHEY_SIMPLEX, 1.05, (225, 232, 240), 2, cv2.LINE_AA)
    cv2.circle(over, (820, 740), 16, (230, 72, 68), -1, cv2.LINE_AA)
    mixed = cv2.addWeighted(rgb, 0.45, over, 0.55, 0)
    # Tight ground-truth box around the overlay for explicit-region tests.
    box = [802, 706, 476, 52]
    return mixed, box


def psnr(a, b):
    mean = np.mean((a.astype(np.float32) - b.astype(np.float32)) ** 2)
    if mean == 0:
        return 99.0
    return float(10 * np.log10(255.0 ** 2 / mean))


class ImagePipelineTests(unittest.TestCase):
    def test_loader_honours_exif_and_unicode_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "壁纸_测试.jpg")
            im = Image.new("RGB", (80, 40), (20, 80, 160))
            exif = im.getexif()
            exif[274] = 6  # rotate 90 CW for display
            im.save(path, quality=95, exif=exif)
            rgb, meta = ip.load_rgb(path)
            self.assertEqual((rgb.shape[1], rgb.shape[0]), (40, 80))
            self.assertEqual(meta["exifOrientation"], 6)
            self.assertEqual(meta["originalWidth"], 80)

    def test_opaque_synthetic_watermark_is_detected_and_explicit_removal_improves_region(self):
        clean = synthetic_background()
        marked, box = add_watermark(clean)
        candidates = ip.detect_watermark_candidates(marked)
        self.assertTrue(candidates, "expected at least one edge overlay candidate")
        x, y, w, h = box
        region = (slice(y, y + h), slice(x, x + w))
        clean_region = clean[region].astype(np.float32)
        marked_region = marked[region].astype(np.float32)
        self.assertGreater(psnr(marked_region, clean_region), 12.0)
        cleaned, report = ip.remove_watermark_regions(marked, [box])
        self.assertTrue(report["applied"])
        self.assertGreater(report["maskPixels"], 100)
        self.assertLess(report["changedAreaPercent"], 3.0)
        before = psnr(marked_region, clean_region)
        after = psnr(cleaned[region].astype(np.float32), clean_region)
        self.assertGreater(after, before + 1.5, "inpainting should move the marked area closer to the clean art")
        # Pixels far from the explicit region must stay untouched.
        self.assertTrue(np.array_equal(cleaned[:500, :600], marked[:500, :600]))

    def test_smooth_unmarked_background_has_no_candidate(self):
        clean = synthetic_background()
        self.assertEqual(ip.detect_watermark_candidates(clean), [])

    def test_explicit_regions_only_apply_with_remove_and_flat_region_fallback_is_reported(self):
        clean = synthetic_background()
        with self.assertRaises(ValueError):
            ip.resolve_regions({"watermarks": {"mode": "auto", "regions": [[800, 700, 120, 30]]}}, [], 1280, 800)
        regions, plan = ip.resolve_regions({"watermarks": {"mode": "remove", "regions": [[800, 700, 120, 30]]}}, [], 1280, 800)
        self.assertEqual(plan["source"], "explicit")
        self.assertEqual(regions, [[800, 700, 120, 30]])
        # No glyph contrast inside this flat crop => explicit expanded region fallback is disclosed.
        _, removal = ip.remove_watermark_regions(clean, regions)
        self.assertTrue(removal["applied"])
        self.assertEqual(removal["maskMode"], "whole-region-fallback")
        self.assertGreater(removal["changedAreaPercent"], 0.0)

    def test_portrait_auto_rotates_then_fits_exact_logical_screen(self):
        portrait = synthetic_background(600, 900)
        rotated, how = ip.apply_rotation(portrait, "auto")
        self.assertEqual(how, "ccw")
        self.assertEqual((rotated.shape[1], rotated.shape[0]), (900, 600))
        fitted, info = ip.fit_to_screen(rotated, 1707, 1067, fit="cover", focus="center")
        self.assertEqual((fitted.shape[1], fitted.shape[0]), (1707, 1067))
        self.assertGreater(info["upscaleFactor"], 1.0)
        self.assertEqual(info["mode"], "cover")
        blur_fit, blur_info = ip.fit_to_screen(rotated, 1707, 1067, fit="contain_blur", focus="center")
        self.assertEqual((blur_fit.shape[1], blur_fit.shape[0]), (1707, 1067))
        self.assertEqual(blur_info["mode"], "contain_blur")

    def test_enhancement_does_not_darken_or_alter_dimensions(self):
        art = synthetic_background(1200, 800)
        enhanced, info = ip.enhance_image(art, 1.6, enhance=True)
        self.assertEqual(enhanced.shape, art.shape)
        self.assertEqual(info["enabled"], True)
        self.assertGreater(info["unsharpAmount"], 0.4)
        self.assertGreater(info["sharpnessAfter"], info["sharpnessBefore"])
        unchanged, off = ip.enhance_image(art, 1.6, enhance=False)
        self.assertTrue(np.array_equal(unchanged, art))
        self.assertEqual(off["unsharpAmount"], 0.0)

    def test_process_writes_wallpaper_sized_jpeg_without_touching_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = os.path.join(tmp, "冬日 人像.png")
            output = os.path.join(tmp, "stage")
            clean = synthetic_background(800, 1300)
            Image.fromarray(clean).save(source)
            with open(source, "rb") as fh:
                before = fh.read()
            rgb, meta = ip.load_rgb(source)
            result = ip.process_rgb(rgb, meta, source, 1707, 1067, 38, output,
                                    rotation="auto", fit="cover", focus="auto", enhance=True,
                                    item={"watermarks": {"mode": "none"}}, preview_dir=None)
            self.assertTrue(result["ok"])
            self.assertTrue(result["outputName"].startswith("w38_"))
            with Image.open(result["outputPath"]) as saved:
                self.assertEqual(saved.size, (1707, 1067))
            self.assertEqual(saved.format, "JPEG")
            with open(source, "rb") as fh:
                self.assertEqual(before, fh.read())
            self.assertEqual(result["rotation"]["applied"], "ccw")
            self.assertIn("style", result)
            self.assertEqual(len(result["style"]["styleTags"]), 6)
            self.assertRegex(result["style"]["dominantColor"], r"^#[0-9a-f]{6}$")
            self.assertTrue(result["style"]["palette"])
            self.assertGreaterEqual(result["style"]["brightness"], 0.0)
            self.assertLessEqual(result["style"]["brightness"], 1.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
