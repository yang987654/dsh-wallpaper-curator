# Changelog

## 0.6.0 — first public release

- Windows wallpaper rotation management in a DSH sidebar modal: gallery, previous/next, select, pause/resume, interval 1–1440 minutes, priority queue.
- Local photo preparation: upload/drop, preview and confirm heuristic watermark hints (tick, draw, or type regions), classical inpainting, rotation/fit/focus, conservative denoise/contrast/sharpening, and priority admission as new `wNN_name.jpg` files. Source files are never overwritten.
- AI-assisted recommendations: local visual features, optional DSH-model summary/search queries using filenames and aggregate statistics only, public image search/download/filter/dedupe, atomic 50-item processed candidate pool, 10 picks per refresh.
- Large preview on click/double-click, reversible 30-minute desktop trial with persistent countdown and undo.
- Automatic expiry admission into personal rotation as `wNN_rec_*.jpg`, next-picture switch, rollback/deferred retry without duplicate admission, and legacy trial migration.
- Two-picture confirmation when applying another recommendation during an active trial: admit/discard/cancel.
- Public release hardening: dedicated default task `WallpaperCuratorRotate`, separate `/wallpaper-curator` API and locale namespace, configurable generic defaults, bilingual documentation, MIT license, release checks, and original illustration.
