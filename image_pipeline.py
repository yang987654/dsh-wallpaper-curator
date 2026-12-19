#!/usr/bin/env python3
"""Wallpaper Studio local image pipeline.

The pipeline is deliberately conservative and entirely local:

1. inspect the source for likely overlay watermarks and optionally inpaint
   confirmed/candidate regions before changing geometry;
2. honour EXIF orientation, rotate portrait art to landscape when requested,
   crop/fit to the primary screen's logical resolution;
3. upscale with Lanczos4 plus light noise-aware denoising/contrast and edge
   sharpening. It never claims to reconstruct detail that is not in the file.

CLI: python image_pipeline.py analyze|process --request request.json --output report.json
"""

import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageOps


SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
MAX_INPUT_PIXELS = 80_000_000
MAX_INPUT_BYTES = 120 * 1024 * 1024


def odd(value, minimum=3, maximum=81):
    n = int(round(value))
    if n % 2 == 0:
        n += 1
    return max(minimum, min(maximum, n))


def clip_box(box, width, height):
    """Return an integer x,y,w,h inside the image, or None."""
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        return None
    try:
        x, y, w, h = [float(v) for v in box]
    except (TypeError, ValueError):
        return None
    left = max(0, min(width, int(math.floor(x))))
    top = max(0, min(height, int(math.floor(y))))
    right = max(left, min(width, int(math.ceil(x + w))))
    bottom = max(top, min(height, int(math.ceil(y + h))))
    if right - left < 3 or bottom - top < 3:
        return None
    return [left, top, right - left, bottom - top]


def iou(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x0, y0 = max(ax, bx), max(ay, by)
    x1, y1 = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    inter = (x1 - x0) * (y1 - y0)
    return float(inter) / float(aw * ah + bw * bh - inter)


def overlap_or_near(a, b, gap_x, gap_y):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return not (
        ax + aw + gap_x < bx
        or bx + bw + gap_x < ax
        or ay + ah + gap_y < by
        or by + bh + gap_y < ay
    )


def merge_boxes(boxes, gap_x, gap_y):
    merged = [list(b) for b in boxes]
    changed = True
    while changed:
        changed = False
        out = []
        while merged:
            cur = merged.pop()
            i = 0
            while i < len(merged):
                other = merged[i]
                if overlap_or_near(cur, other, gap_x, gap_y):
                    x0 = min(cur[0], other[0])
                    y0 = min(cur[1], other[1])
                    x1 = max(cur[0] + cur[2], other[0] + other[2])
                    y1 = max(cur[1] + cur[3], other[1] + other[3])
                    cur = [x0, y0, x1 - x0, y1 - y0]
                    merged.pop(i)
                    changed = True
                    i = 0
                else:
                    i += 1
            out.append(cur)
        merged = out
    return merged


def load_rgb(path):
    """Load first frame, honour EXIF orientation, and composite alpha.

    Coordinates returned by detection and accepted as watermark regions are in
    this EXIF-oriented source space, before the wallpaper rotation step.
    """
    p = Path(path)
    stat = p.stat()
    if stat.st_size > MAX_INPUT_BYTES:
        raise ValueError("image file is larger than 120 MiB")
    with Image.open(p) as opened:
        fmt = opened.format or "unknown"
        frames = int(getattr(opened, "n_frames", 1) or 1)
        width0, height0 = opened.size
        if width0 * height0 > MAX_INPUT_PIXELS:
            raise ValueError("image has too many pixels (limit 80 MP)")
        exif_orientation = int(opened.getexif().get(274, 1) or 1)
        oriented = ImageOps.exif_transpose(opened)
        had_alpha = oriented.mode in ("RGBA", "LA") or "transparency" in oriented.info
        if had_alpha:
            rgba = np.asarray(oriented.convert("RGBA"), dtype=np.uint8)
            alpha = rgba[:, :, 3:4].astype(np.float32) / 255.0
            rgb = rgba[:, :, :3].astype(np.float32)
            visible = alpha[:, :, 0] > 0.02
            if np.any(visible):
                bg = rgb[visible].mean(axis=0)
            else:
                bg = np.array([32.0, 32.0, 32.0], dtype=np.float32)
            comp = rgb * alpha + bg[None, None, :] * (1.0 - alpha)
            arr = np.clip(comp + 0.5, 0, 255).astype(np.uint8)
        else:
            arr = np.asarray(oriented.convert("RGB"), dtype=np.uint8)
        if arr.ndim != 3 or arr.shape[0] < 8 or arr.shape[1] < 8:
            raise ValueError("image is too small")
        info = {
            "format": fmt,
            "frames": frames,
            "originalWidth": width0,
            "originalHeight": height0,
            "exifOrientation": exif_orientation,
            "hadAlpha": bool(had_alpha),
            "width": int(arr.shape[1]),
            "height": int(arr.shape[0]),
        }
        return np.ascontiguousarray(arr), info


def suggest_rotation(rgb):
    h, w = rgb.shape[:2]
    return "ccw" if h > w else "none"


def apply_rotation(rgb, mode):
    mode = (mode or "auto").lower()
    if mode == "auto":
        mode = suggest_rotation(rgb)
    if mode in ("none", "0"):
        return rgb.copy(), "none"
    if mode in ("ccw", "90", "90ccw", "left"):
        return np.ascontiguousarray(np.rot90(rgb, 1)), "ccw"
    if mode in ("cw", "90cw", "right"):
        return np.ascontiguousarray(np.rot90(rgb, -1)), "cw"
    if mode in ("180", "flip"):
        return np.ascontiguousarray(np.rot90(rgb, 2)), "180"
    raise ValueError("rotation must be one of: auto, none, ccw, cw, 180")


def _candidate_from_zone(rgb, zone_name, x0, y0, x1, y1, high_only):
    """Find compact high-local-contrast overlay-like boxes in one edge zone."""
    h, w = rgb.shape[:2]
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    zw, zh = x1 - x0, y1 - y0
    if zw < 24 or zh < 12:
        return []
    roi = rgb[y0:y1, x0:x1]
    gray = cv2.cvtColor(roi, cv2.COLOR_RGB2GRAY)
    hsv = cv2.cvtColor(roi, cv2.COLOR_RGB2HSV)
    k = odd(min(zw, zh) * 0.24 + 9, 9, 35)
    if k >= min(zw, zh):
        k = odd(min(zw, zh) - 2, 3)
    median = cv2.medianBlur(gray, k)
    diff = cv2.absdiff(gray, median)
    values = diff.reshape(-1)
    threshold = max(13.0, min(48.0, float(np.percentile(values, 82)) * 1.35 + 5.0))
    if high_only:
        threshold = max(threshold, 22.0)
    raw = (diff > threshold).astype(np.uint8) * 255
    raw = cv2.morphologyEx(raw, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    kw = odd(max(5, zw * 0.018), 5, 31)
    joined = cv2.morphologyEx(
        raw,
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_RECT, (kw, 3)),
    )
    contours, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    parts = []
    for contour in contours:
        bx, by, bw, bh = cv2.boundingRect(contour)
        if bw < 7 or bh < 5:
            continue
        box_area = bw * bh
        if box_area < 36 or box_area > zw * zh * 0.55:
            continue
        sub_raw = raw[by:by + bh, bx:bx + bw] > 0
        pixels = int(np.count_nonzero(sub_raw))
        density = float(pixels) / float(box_area)
        if pixels < 12 or density < 0.025 or density > 0.72:
            continue
        sub_diff = diff[by:by + bh, bx:bx + bw][sub_raw]
        contrast = float(np.percentile(sub_diff, 70)) if sub_diff.size else 0.0
        sat = hsv[by:by + bh, bx:bx + bw, 1][sub_raw]
        low_sat = float(np.mean(sat < 95)) if sat.size else 0.0
        aspect = float(bw) / float(bh)
        aspect_score = 1.0 if 1.1 <= aspect <= 22.0 else (0.6 if aspect >= 0.45 else 0.25)
        contrast_score = min(1.0, contrast / 52.0)
        density_score = 1.0 - min(1.0, abs(density - 0.22) / 0.42)
        confidence = (
            0.46 * contrast_score
            + 0.20 * low_sat
            + 0.20 * aspect_score
            + 0.14 * density_score
        )
        # Edge zones are priors, not proof; keep only reasonably strong parts.
        if confidence < 0.43:
            continue
        parts.append(
            {
                "box": [x0 + bx, y0 + by, bw, bh],
                "confidence": round(min(0.97, confidence), 3),
                "contrast": round(contrast, 1),
                "density": round(density, 3),
                "lowSaturation": round(low_sat, 3),
                "zone": zone_name,
            }
        )
    gap_x = max(5, int(round(zw * 0.035)))
    gap_y = max(3, int(round(zh * 0.10)))
    grouped = {}
    for part in parts:
        grouped.setdefault(tuple(part["box"]), part)
    merged = []
    remaining = list(grouped.values())
    while remaining:
        current = remaining.pop()
        cur_box = current["box"]
        members = [current]
        again = True
        while again:
            again = False
            for i in range(len(remaining) - 1, -1, -1):
                other = remaining[i]
                if overlap_or_near(cur_box, other["box"], gap_x, gap_y):
                    members.append(other)
                    ox, oy, ow, oh = other["box"]
                    x1n = max(cur_box[0] + cur_box[2], ox + ow)
                    y1n = max(cur_box[1] + cur_box[3], oy + oh)
                    cur_box = [
                        min(cur_box[0], ox),
                        min(cur_box[1], oy),
                        x1n - min(cur_box[0], ox),
                        y1n - min(cur_box[1], oy),
                    ]
                    remaining.pop(i)
                    again = True
        if cur_box[2] < 9 or cur_box[3] < 7:
            continue
        weights = [max(0.05, m["confidence"]) for m in members]
        total = sum(weights)
        confidence = sum(w * m["confidence"] for w, m in zip(weights, members)) / total
        # Multi-part overlays (logo + text) are more text-like than a lone blob.
        if len(members) >= 2:
            confidence = min(0.97, confidence + 0.05)
        merged.append(
            {
                "x": int(cur_box[0]),
                "y": int(cur_box[1]),
                "width": int(cur_box[2]),
                "height": int(cur_box[3]),
                "confidence": round(confidence, 3),
                "zone": zone_name,
                "parts": len(members),
            }
        )
    return merged


def detect_watermark_candidates(rgb):
    """Heuristic candidate detection for semi-opaque overlay marks in edges.

    This is an assistant for a visual check, not an OCR or a guarantee. Explicit
    regions supplied by the caller are always honoured for removal.
    """
    h, w = rgb.shape[:2]
    # Only lower corner bands: broad photo textures elsewhere produce too many
    # false hints. Even here these are proposals for visual review, not proof.
    zones = [
        ("bottom-right", int(w * 0.55), int(h * 0.76), w, h),
        ("bottom-left", 0, int(h * 0.76), int(w * 0.45), h),
    ]
    collected = []
    for name, x0, y0, x1, y1 in zones:
        candidate = _candidate_from_zone(rgb, name, x0, y0, x1, y1, False)
        for item in candidate:
            if item["width"] > w * 0.36 or item["height"] > h * 0.17:
                continue
            if item["width"] * item["height"] > w * h * 0.045:
                continue
            if item["width"] / float(max(1, item["height"])) < 0.65:
                continue
            box = [item["x"], item["y"], item["width"], item["height"]]
            duplicate = False
            for existing in collected:
                ex = [existing["x"], existing["y"], existing["width"], existing["height"]]
                ix0, iy0 = max(box[0], ex[0]), max(box[1], ex[1])
                ix1, iy1 = min(box[0] + box[2], ex[0] + ex[2]), min(box[1] + box[3], ex[1] + ex[3])
                if ix1 > ix0 and iy1 > iy0:
                    inter = float((ix1 - ix0) * (iy1 - iy0))
                    if inter / float(min(box[2] * box[3], ex[2] * ex[3])) > 0.35:
                        duplicate = True
                        break
            if duplicate:
                continue
            collected.append(item)
    # Keep only the strongest handful so a photo's busy corner is not flooded.
    collected.sort(key=lambda item: item["confidence"], reverse=True)
    collected = collected[:6]
    for item in collected:
        # A local heuristic cannot establish that an edge pattern is a
        # watermark. Explicit, visually confirmed regions drive inpainting.
        item["autoApply"] = False
    collected.sort(key=lambda item: (item["y"], item["x"]))
    return collected


def _watermark_mask(rgb, box):
    """Extract glyph/logo pixels inside a caller-provided box, not the whole box."""
    h, w = rgb.shape[:2]
    x, y, bw, bh = box
    roi = rgb[y:y + bh, x:x + bw]
    k = odd(min(51, max(15, min(bh, bw) * 0.8)), 9, 51)
    if k >= min(bh, bw):
        k = odd(min(bh, bw) - 2, 3)
    bg = cv2.medianBlur(roi, k)
    diff = np.max(np.abs(roi.astype(np.int16) - bg.astype(np.int16)), axis=2)
    d8 = np.clip(diff, 0, 255).astype(np.uint8)
    otsu, _ = cv2.threshold(d8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    threshold = max(11.0, min(42.0, float(otsu) * 0.55))
    mask_roi = (diff > threshold).astype(np.uint8) * 255
    # Drop isolated single-pixel specks, then cover anti-aliased glyph edges.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask_roi, connectivity=8)
    cleaned = np.zeros_like(mask_roi)
    for label in range(1, count):
        if int(stats[label, cv2.CC_STAT_AREA]) >= 2:
            cleaned[labels == label] = 255
    fallback_whole_region = False
    if np.count_nonzero(cleaned) < 6:
        # A caller explicitly marked this area but no stroke contrast could be
        # isolated (flat logo / damaged mask): use the full confirmed interior.
        cleaned[:] = 255
        fallback_whole_region = True
    cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
    cleaned = cv2.dilate(cleaned, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)), iterations=1)
    full = np.zeros((h, w), dtype=np.uint8)
    full[y:y + bh, x:x + bw] = cleaned
    return full, fallback_whole_region


def remove_watermark_regions(rgb, regions):
    h, w = rgb.shape[:2]
    mask = np.zeros((h, w), dtype=np.uint8)
    applied = []
    fallback_used = False
    for raw in regions:
        box = clip_box(raw, w, h)
        if box is None:
            continue
        # Caller boxes are often tight around the visible glyphs. Search a small
        # halo outside the box too, otherwise anti-aliased edges/glow survive
        # and seeding inpaint from that border leaves a readable ghost.
        margin = max(6, int(round(min(box[2], box[3]) * 0.20)))
        expanded = clip_box([box[0] - margin, box[1] - margin, box[2] + 2 * margin, box[3] + 2 * margin], w, h) or box
        part, fallback = _watermark_mask(rgb, expanded)
        fallback_used = fallback_used or fallback
        mask = np.maximum(mask, part)
        applied.append(box)
    if not applied or not np.any(mask):
        return rgb.copy(), {
            "applied": False,
            "regions": [],
            "maskPixels": 0,
            "changedAreaPercent": 0.0,
            "method": None,
            "maskMode": "none",
        }
    binary = (mask > 0).astype(np.uint8) * 255
    ring_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))
    ring = cv2.dilate(binary, ring_kernel, iterations=1)
    ring[binary > 0] = 0
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    lap = cv2.Laplacian(gray, cv2.CV_32F, ksize=3)
    ring_values = lap[ring > 0]
    texture = float(np.std(ring_values)) if ring_values.size else 0.0
    # Smooth backgrounds inpaint cleanly with Telea; busier corners use NS.
    method = cv2.INPAINT_NS if texture > 19.0 else cv2.INPAINT_TELEA
    radius = 5 if texture > 19.0 else 3
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    inpainted = cv2.inpaint(bgr, binary, radius, method)
    out = cv2.cvtColor(inpainted, cv2.COLOR_BGR2RGB)
    changed = float(np.count_nonzero(binary)) / float(h * w) * 100.0
    return out, {
        "applied": True,
        "regions": applied,
        "maskPixels": int(np.count_nonzero(binary)),
        "changedAreaPercent": round(changed, 4),
        "method": "ns" if method == cv2.INPAINT_NS else "telea",
        "maskMode": "whole-region-fallback" if fallback_used else "detected-strokes",
        "ringTexture": round(texture, 2),
    }


def choose_focus(rgb, focus):
    """Return a normalized crop focus point using user hint or face detection."""
    h, w = rgb.shape[:2]
    mode = (focus or "auto").lower()
    presets = {
        "center": (0.5, 0.5),
        "top": (0.5, 0.20),
        "bottom": (0.5, 0.80),
        "left": (0.20, 0.5),
        "right": (0.80, 0.5),
    }
    if mode in presets:
        return presets[mode], mode
    if mode != "auto":
        return (0.5, 0.5), "center"
    try:
        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        cascade = cv2.CascadeClassifier(cascade_path)
        small_w = 640
        small_h = max(1, int(round(h * small_w / float(w))))
        small = cv2.resize(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), (small_w, small_h), interpolation=cv2.INTER_AREA)
        faces = cascade.detectMultiScale(small, scaleFactor=1.1, minNeighbors=5, minSize=(28, 28))
        if len(faces) > 0:
            areas = [float(f[2] * f[3]) for f in faces]
            total = sum(areas)
            cx = sum((f[0] + f[2] * 0.5) * area for f, area in zip(faces, areas)) / total / small_w
            cy = sum((f[1] + f[3] * 0.62) * area for f, area in zip(faces, areas)) / total / small_h
            return (max(0.08, min(0.92, cx)), max(0.08, min(0.92, cy))), "face"
    except Exception:
        pass
    return (0.5, 0.5), "center"


def fit_to_screen(rgb, target_width, target_height, fit="cover", focus="auto"):
    h, w = rgb.shape[:2]
    fit = (fit or "cover").lower()
    if fit not in ("cover", "contain_blur"):
        raise ValueError("fit must be cover or contain_blur")
    target_aspect = float(target_width) / float(target_height)
    (fx, fy), focus_source = choose_focus(rgb, focus)
    if fit == "cover":
        if float(w) / float(h) > target_aspect:
            crop_w = int(round(h * target_aspect))
            crop_h = h
        else:
            crop_w = w
            crop_h = int(round(w / target_aspect))
        crop_w = max(8, min(w, crop_w))
        crop_h = max(8, min(h, crop_h))
        x0 = int(round(fx * w - crop_w / 2.0))
        y0 = int(round(fy * h - crop_h / 2.0))
        x0 = max(0, min(w - crop_w, x0))
        y0 = max(0, min(h - crop_h, y0))
        crop = rgb[y0:y0 + crop_h, x0:x0 + crop_w]
        interp = cv2.INTER_AREA if crop_w >= target_width and crop_h >= target_height else cv2.INTER_LANCZOS4
        resized = cv2.resize(crop, (target_width, target_height), interpolation=interp)
        effective_scale = max(float(target_width) / float(w), float(target_height) / float(h))
        info = {
            "mode": fit,
            "crop": [int(x0), int(y0), int(crop_w), int(crop_h)],
            "focus": focus_source,
            "focusPoint": [round(fx, 4), round(fy, 4)],
            "upscaleFactor": round(effective_scale, 3),
            "interpolation": "area" if interp == cv2.INTER_AREA else "lanczos4",
        }
        return resized, info
    # Contain + blurred cover backdrop, for pictures where cropping is undesirable.
    cover_h = int(round(w * target_height / float(target_width))) if float(w) / float(h) > target_aspect else h
    if float(w) / float(h) > target_aspect:
        bw = int(round(h * target_aspect))
        bh = h
    else:
        bw = w
        bh = int(round(w / target_aspect))
    bx0 = max(0, min(w - bw, int(round(fx * w - bw / 2.0))))
    by0 = max(0, min(h - bh, int(round(fy * h - bh / 2.0))))
    backdrop = cv2.resize(rgb[by0:by0 + bh, bx0:bx0 + bw], (target_width, target_height), interpolation=cv2.INTER_LANCZOS4)
    backdrop = cv2.GaussianBlur(backdrop, (0, 0), max(target_width, target_height) / 70.0)
    backdrop = np.clip(backdrop.astype(np.float32) * 0.72 + 8.0, 0, 255).astype(np.uint8)
    scale = min(float(target_width) / float(w), float(target_height) / float(h))
    fg_w = max(1, int(round(w * scale)))
    fg_h = max(1, int(round(h * scale)))
    interp = cv2.INTER_AREA if scale <= 1.0 else cv2.INTER_LANCZOS4
    fg = cv2.resize(rgb, (fg_w, fg_h), interpolation=interp)
    ox = (target_width - fg_w) // 2
    oy = (target_height - fg_h) // 2
    out = backdrop.copy()
    out[oy:oy + fg_h, ox:ox + fg_w] = fg
    info = {
        "mode": fit,
        "focus": focus_source,
        "focusPoint": [round(fx, 4), round(fy, 4)],
        "foreground": [int(fg_w), int(fg_h)],
        "upscaleFactor": round(scale, 3),
        "interpolation": "blur-fill+contain",
    }
    return out, info


def _sharpness(rgb):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_32F, ksize=3).var())


def _noise_sigma(rgb):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    med = cv2.medianBlur(gray, 3)
    residual = gray.astype(np.float32) - med.astype(np.float32)
    return float(np.median(np.abs(residual)) / 0.6745)


def _rgb_hex(rgb_triplet):
    return "#{:02x}{:02x}{:02x}".format(
        int(np.clip(rgb_triplet[0], 0, 255)),
        int(np.clip(rgb_triplet[1], 0, 255)),
        int(np.clip(rgb_triplet[2], 0, 255)),
    )


def style_features(rgb):
    """Compact deterministic visual-style vector for commonality and matching."""
    small = cv2.resize(rgb, (192, 120), interpolation=cv2.INTER_AREA)
    rgb_f = small.astype(np.float32) / 255.0
    lab = cv2.cvtColor(small, cv2.COLOR_RGB2LAB).astype(np.float32)
    hsv = cv2.cvtColor(small, cv2.COLOR_RGB2HSV).astype(np.float32)
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY).astype(np.float32)
    r = rgb_f[:, :, 0]
    g = rgb_f[:, :, 1]
    b = rgb_f[:, :, 2]
    rg = r - g
    yb = 0.5 * (r + g) - b
    colorfulness_raw = math.sqrt(float(np.std(rg) ** 2 + np.std(yb) ** 2)) + 0.3 * math.sqrt(
        float(np.mean(rg) ** 2 + np.mean(yb) ** 2)
    )
    brightness = float(lab[:, :, 0].mean() / 255.0)
    contrast = float(min(1.0, lab[:, :, 0].std() / 62.0))
    saturation = float(hsv[:, :, 1].mean() / 255.0)
    colorfulness = float(min(1.0, colorfulness_raw / 1.8))
    warmth = float((r.mean() - b.mean() + 1.0) / 2.0)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    magnitude = np.sqrt(gx * gx + gy * gy)
    edge_density = float(min(1.0, np.mean(magnitude > 38.0) / 0.32))
    sharpness = float(min(1.0, math.log1p(float(np.var(cv2.Laplacian(gray, cv2.CV_32F)))) / math.log1p(4000.0)))
    lab_a = float(np.clip((lab[:, :, 1].reshape(-1).mean() / 255.0), 0.0, 1.0))
    lab_b = float(np.clip((lab[:, :, 2].reshape(-1).mean() / 255.0), 0.0, 1.0))
    sat_weight = np.clip(hsv[:, :, 1] / 255.0, 0.0, 1.0) * np.clip(hsv[:, :, 2] / 255.0, 0.0, 1.0)
    weight_sum = float(sat_weight.sum())
    if weight_sum > 1e-4:
        radians = np.deg2rad(hsv[:, :, 0] * 2.0)
        hue_sin = float((np.sin(radians) * sat_weight).sum() / weight_sum)
        hue_cos = float((np.cos(radians) * sat_weight).sum() / weight_sum)
    else:
        hue_sin, hue_cos = 0.0, 1.0
    # Dominant color from a tiny deterministic k-means sample.
    pixels = rgb.reshape(-1, 3)[:: max(1, rgb.shape[0] * rgb.shape[1] // 3000)].astype(np.float32)
    k = 4
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.5)
    try:
        compactness, labels, centers = cv2.kmeans(pixels, k, None, criteria, 2, cv2.KMEANS_PP_CENTERS)
        counts = np.bincount(labels.reshape(-1), minlength=k).astype(np.float32)
        order = np.argsort(-counts)
        palette = [
            {"hex": _rgb_hex(centers[idx]), "share": round(float(counts[idx] / counts.sum()), 3)}
            for idx in order
        ]
    except Exception:
        palette = [{"hex": _rgb_hex(rgb.reshape(-1, 3).mean(axis=0)), "share": 1.0}]
    tags = []
    tags.append("dark" if brightness < 0.34 else ("bright" if brightness > 0.67 else "balanced"))
    tags.append("vivid" if saturation > 0.42 else ("muted" if saturation < 0.20 else "natural"))
    tags.append("warm" if warmth > 0.58 else ("cool" if warmth < 0.42 else "neutral"))
    tags.append("colorful" if colorfulness > 0.55 else ("soft" if colorfulness < 0.28 else "moderate"))
    tags.append("detailed" if edge_density > 0.55 else ("clean" if edge_density < 0.24 else "textured"))
    tags.append("crisp" if sharpness > 0.55 else ("soft-focus" if sharpness < 0.26 else "balanced-focus"))
    return {
        "brightness": round(brightness, 4),
        "saturation": round(saturation, 4),
        "colorfulness": round(colorfulness, 4),
        "warmth": round(warmth, 4),
        "contrast": round(contrast, 4),
        "edgeDensity": round(edge_density, 4),
        "sharpness": round(sharpness, 4),
        "labA": round(lab_a, 4),
        "labB": round(lab_b, 4),
        "hueSin": round(hue_sin, 4),
        "hueCos": round(hue_cos, 4),
        "dominantColor": palette[0]["hex"],
        "palette": palette,
        "styleTags": tags,
    }


def enhance_image(rgb, upscale_factor, enhance=True):
    before_sharpness = _sharpness(rgb)
    before_noise = _noise_sigma(rgb)
    info = {
        "enabled": bool(enhance),
        "denoise": "none",
        "contrast": "none",
        "unsharpAmount": 0.0,
        "sharpnessBefore": round(before_sharpness, 2),
        "sharpnessAfter": round(before_sharpness, 2),
        "noiseEstimateBefore": round(before_noise, 3),
    }
    if not enhance:
        return rgb.copy(), info
    current = rgb.copy()
    # Mild edge-preserving denoise only when noise estimate says it is useful.
    if before_noise >= 2.25:
        current = cv2.bilateralFilter(current, d=5, sigmaColor=16.0, sigmaSpace=2.0)
        info["denoise"] = "bilateral-light"
    # Gentle local contrast only for flat / low-contrast inputs.
    gray = cv2.cvtColor(current, cv2.COLOR_RGB2GRAY)
    low, high = np.percentile(gray, [2, 98])
    if float(high - low) < 142.0:
        lab = cv2.cvtColor(current, cv2.COLOR_RGB2LAB)
        clahe = cv2.createCLAHE(clipLimit=1.25, tileGridSize=(8, 8))
        boosted = clahe.apply(lab[:, :, 0])
        lab[:, :, 0] = cv2.addWeighted(lab[:, :, 0], 0.55, boosted, 0.45, 0)
        current = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
        info["contrast"] = "clahe-light"
    # Unsharp mask on luminance-like RGB with a halo-limiting amount.
    amount = 0.20
    if upscale_factor > 1.05:
        amount = 0.48 + min(0.22, max(0.0, upscale_factor - 1.0) * 0.18)
    if before_sharpness < 45.0:
        amount = min(0.80, amount + 0.16)
    sigma = 1.0 + min(0.7, max(0.0, upscale_factor - 1.0) * 0.45)
    blurred = cv2.GaussianBlur(current, (0, 0), sigma)
    sharpened = cv2.addWeighted(current, 1.0 + amount, blurred, -amount, 0)
    # Keep any extreme halo within a conservative blend.
    out = cv2.addWeighted(current, 0.15, sharpened, 0.85, 0)
    info["unsharpAmount"] = round(amount, 3)
    info["unsharpSigma"] = round(sigma, 3)
    info["sharpnessAfter"] = round(_sharpness(out), 2)
    info["noiseEstimateAfter"] = round(_noise_sigma(out), 3)
    return out, info


def annotate_preview(rgb, candidates, preview_path, max_width=1400):
    """Save a JPG preview with numbered candidate boxes for visual checking."""
    h, w = rgb.shape[:2]
    preview = Image.fromarray(rgb)
    draw = ImageDraw.Draw(preview)
    for i, candidate in enumerate(candidates, start=1):
        x, y, bw, bh = candidate["x"], candidate["y"], candidate["width"], candidate["height"]
        color = (255, 196, 0) if candidate.get("autoApply") else (255, 105, 90)
        for offset in range(2):
            draw.rectangle([x - offset, y - offset, x + bw + offset, y + bh + offset], outline=color, width=1)
        label = "WM{} {:.2f}".format(i, candidate["confidence"])
        label_w = max(48, len(label) * 6 + 6)
        ty = max(0, y - 12)
        draw.rectangle([x, ty, min(w, x + label_w), ty + 11], fill=color)
        draw.text((x + 2, ty), label, fill=(18, 18, 18))
    if w > max_width:
        nh = max(1, int(round(h * max_width / float(w))))
        preview = preview.resize((max_width, nh), Image.LANCZOS)
    os.makedirs(os.path.dirname(preview_path), exist_ok=True)
    preview.save(preview_path, format="JPEG", quality=86, optimize=True)


def analyze_rgb(rgb, meta, source_path, target_width, target_height, preview_dir=None):
    candidates = detect_watermark_candidates(rgb)
    report = {
        "ok": True,
        "sourcePath": str(source_path),
        "name": os.path.basename(str(source_path)),
        "format": meta["format"],
        "frames": meta["frames"],
        "originalWidth": meta["originalWidth"],
        "originalHeight": meta["originalHeight"],
        "width": int(rgb.shape[1]),
        "height": int(rgb.shape[0]),
        "exifOrientation": meta["exifOrientation"],
        "hadAlpha": meta["hadAlpha"],
        "targetWidth": int(target_width),
        "targetHeight": int(target_height),
        "suggestedRotation": suggest_rotation(rgb),
        "suggestedFit": "cover",
        "hasWatermarkHints": len(candidates) > 0,
        "watermarkStatus": "needs_visual_confirmation" if candidates else "no_hint_found",
        "autoRemoveAvailable": False,
        "watermarkCandidates": candidates,
        "sharpnessEstimate": round(_sharpness(rgb), 2),
        "noiseEstimate": round(_noise_sigma(rgb), 3),
        "limitations": "Heuristic low-corner overlay proposals only; candidates can be false positives or misses and are never removed without explicit confirmation. Explicit regions are accepted in pre-rotation pixel coordinates.",
    }
    if preview_dir:
        stem = re.sub(r"[^A-Za-z0-9_.-]+", "_", os.path.splitext(os.path.basename(str(source_path)))[0])[:48] or "image"
        digest = hashlib.sha1(str(source_path).encode("utf-8")).hexdigest()[:8]
        preview_path = os.path.join(preview_dir, "{}_{}_wm_preview.jpg".format(stem, digest))
        annotate_preview(rgb, candidates, preview_path)
        report["previewPath"] = preview_path
    return report


def slugify(path):
    stem = os.path.splitext(os.path.basename(str(path)))[0]
    ascii_stem = stem.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "_", ascii_stem).strip("_")
    if not slug:
        digest = hashlib.sha1(str(path).encode("utf-8")).hexdigest()[:8]
        slug = "image_" + digest
    return slug[:24].rstrip("_") or "image"


def resolve_regions(item, candidates, width, height):
    """Resolve per-input watermark instruction to explicit rectangles."""
    spec = item.get("watermarks")
    if not isinstance(spec, dict):
        spec = {}
    mode = str(spec.get("mode") or "auto").lower()
    if mode not in ("auto", "remove", "none"):
        raise ValueError("watermarks.mode must be auto, remove, or none")
    raw_regions = spec.get("regions")
    explicit = isinstance(raw_regions, list) and len(raw_regions) > 0
    if mode == "none":
        return [], {"mode": mode, "source": "disabled"}
    if explicit:
        if mode != "remove":
            raise ValueError("explicit watermark regions require mode=remove")
        regions = []
        for raw in raw_regions:
            clipped = clip_box(raw, width, height)
            if clipped is not None:
                regions.append(clipped)
        if not regions:
            raise ValueError("watermark regions did not contain a valid x,y,w,h inside the image")
        return regions, {"mode": mode, "source": "explicit"}
    if mode == "remove":
        raise ValueError("mode=remove requires explicit visually confirmed regions; candidate boxes are hints only")
    # auto: candidates are reported by analyze, but never blindly inpainted.
    return [], {"mode": mode, "source": "needs-visual-confirmation"}


def process_rgb(rgb, meta, source_path, target_width, target_height, start_number, output_dir,
                rotation="auto", fit="cover", focus="auto", enhance=True, item=None, preview_dir=None):
    item = item or {}
    analysis = analyze_rgb(rgb, meta, source_path, target_width, target_height, preview_dir=None)
    regions, wm_plan = resolve_regions(item, analysis["watermarkCandidates"], rgb.shape[1], rgb.shape[0])
    cleaned, removal = remove_watermark_regions(rgb, regions)
    rotated, rotation_applied = apply_rotation(cleaned, rotation)
    fitted, fit_info = fit_to_screen(rotated, target_width, target_height, fit=fit, focus=focus)
    final, enhancement = enhance_image(fitted, fit_info["upscaleFactor"], enhance=bool(enhance))
    number = int(start_number)
    if number < 1 or number > 99:
        raise ValueError("wallpaper index exceeds the wNN naming limit (01-99)")
    output_name = "w{:02d}_{}.jpg".format(number, slugify(source_path))
    os.makedirs(output_dir, exist_ok=True)
    tmp_path = os.path.join(output_dir, output_name + ".part")
    final_path = os.path.join(output_dir, output_name)
    Image.fromarray(final).save(tmp_path, format="JPEG", quality=95, optimize=True, progressive=True, subsampling=1)
    os.replace(tmp_path, final_path)
    return {
        "ok": True,
        "sourcePath": str(source_path),
        "source": meta,
        "outputName": output_name,
        "outputPath": final_path,
        "outputBytes": int(os.path.getsize(final_path)),
        "targetWidth": int(target_width),
        "targetHeight": int(target_height),
        "watermarks": {
            "mode": wm_plan["mode"],
            "source": wm_plan["source"],
            "detected": analysis["watermarkCandidates"],
            "removed": bool(removal["applied"]),
            "removal": removal,
        },
        "rotation": {
            "requested": rotation,
            "applied": rotation_applied,
            "dimensionsAfter": [int(rotated.shape[1]), int(rotated.shape[0])],
        },
        "fit": fit_info,
        "enhancement": enhancement,
        "style": style_features(final),
        "previewPath": analysis.get("previewPath"),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["analyze", "style", "process"])
    parser.add_argument("--request", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    started = time.time()
    report_path = args.output
    try:
        with open(args.request, "r", encoding="utf-8") as fh:
            request = json.load(fh)
        target_width = int(request.get("targetWidth", 1707))
        target_height = int(request.get("targetHeight", 1067))
        if target_width < 320 or target_height < 240 or target_width > 16384 or target_height > 16384:
            raise ValueError("invalid target screen dimensions")
        inputs = request.get("inputs") or []
        if not isinstance(inputs, list) or len(inputs) == 0:
            raise ValueError("no input images")
        max_inputs = 250 if args.mode == "style" else 30
        if len(inputs) > max_inputs:
            raise ValueError("at most {} input images per request".format(max_inputs))
        results = []
        if args.mode == "style":
            for item in inputs:
                path = item.get("path") if isinstance(item, dict) else str(item)
                try:
                    rgb, meta = load_rgb(path)
                    results.append({
                        "ok": True,
                        "sourcePath": str(path),
                        "name": os.path.basename(str(path)),
                        "width": int(rgb.shape[1]),
                        "height": int(rgb.shape[0]),
                        "style": style_features(rgb),
                    })
                except Exception as exc:
                    results.append({"ok": False, "sourcePath": str(path), "error": str(exc)})
            report = {
                "ok": True,
                "mode": "style",
                "items": results,
                "succeeded": sum(1 for item in results if item.get("ok")),
                "elapsedSeconds": round(time.time() - started, 3),
            }
        elif args.mode == "analyze":
            preview_dir = request.get("previewDir")
            for item in inputs:
                path = item.get("path") if isinstance(item, dict) else str(item)
                try:
                    rgb, meta = load_rgb(path)
                    results.append(analyze_rgb(rgb, meta, path, target_width, target_height, preview_dir))
                except Exception as exc:
                    results.append({"ok": False, "sourcePath": str(path), "error": str(exc)})
            report = {
                "ok": True,
                "mode": "analyze",
                "targetWidth": target_width,
                "targetHeight": target_height,
                "items": results,
                "elapsedSeconds": round(time.time() - started, 3),
            }
        else:
            output_dir = request.get("outputDir")
            if not output_dir:
                raise ValueError("outputDir is required for process")
            start_number = int(request.get("startNumber") or 1)
            rotation = str(request.get("rotation") or "auto")
            fit = str(request.get("fit") or "cover")
            focus = str(request.get("focus") or "auto")
            enhance = request.get("enhance", True) is not False
            preview_dir = request.get("previewDir")
            next_number = start_number
            for item in inputs:
                path = item.get("path")
                try:
                    rgb, meta = load_rgb(path)
                    result = process_rgb(rgb, meta, path, target_width, target_height, next_number, output_dir,
                                         rotation=rotation, fit=fit, focus=focus, enhance=enhance,
                                         item=item, preview_dir=preview_dir)
                    next_number += 1
                    results.append(result)
                except Exception as exc:
                    results.append({"ok": False, "sourcePath": str(path), "error": str(exc)})
            report = {
                "ok": True,
                "mode": "process",
                "targetWidth": target_width,
                "targetHeight": target_height,
                "items": results,
                "succeeded": sum(1 for item in results if item.get("ok")),
                "failed": sum(1 for item in results if not item.get("ok")),
                "nextNumber": next_number,
                "elapsedSeconds": round(time.time() - started, 3),
            }
    except Exception as exc:
        report = {"ok": False, "error": str(exc)}
    os.makedirs(os.path.dirname(os.path.abspath(report_path)), exist_ok=True)
    with open(report_path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
    return 0 if report.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
