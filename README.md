# Wallpaper curator · 壁纸策展

A Windows wallpaper rotation manager for **DeepSeek Harness (DSH)**, with photo preparation, AI-assisted wallpaper discovery, reversible desktop trials, and a Confirmation step before admitting a recommendation to personal rotation.

![Wallpaper curator feature illustration](docs/preview.svg)

The plugin runs entirely inside DSH: it is **not** a standalone desktop application. It requires Windows 10/11 and DSH `^0.3.0-rc.4` (tested on `0.3.0-rc.4`).

## What it does

### Rotation manager

Click the **picture icon at the bottom of the left sidebar** to open the manager dialog. It shows the current library wallpaper, task status, next/last run, rotation interval and priority queue. From the dialog you can:

- switch to the previous/next library picture or select any thumbnail immediately;
- pause/resume automatic rotation and set an interval from 1 to 1440 minutes;
- enable rotation when the dedicated task does not exist yet.

The library is `%USERPROFILE%\Pictures\Wallpapers` by default and contains Windows-safe JPEG files named `wNN_name.jpg` (`w01`–`w99`). The plugin only touches files matching that rule. Data, logs, queues and previews live in `%LOCALAPPDATA%\dsh-wallpaper-curator` by default.

### Add photos from inside DSH

Open **Choose photos** in the manager or drop images into the dashed area (up to 20 at a time, 120 MiB each; JPG, PNG, WebP, BMP, TIFF). Uploads stay in the plugin data directory. Analysis shows dimensions, orientation, sharpness/noise estimates and labelled watermark hints.

Watermark hints are heuristic and can be false positives or miss translucent marks. **Nothing is removed automatically.** Tick only the confirmed candidate boxes, draw regions on the preview with the mouse, or enter `[x, y, width, height]` coordinates precisely. Confirmed regions are repaired locally with classical inpainting; elsewhere the original pixels remain untouched.

The same local Python pipeline can rotate, fit or contain the image for the primary screen, and apply conservative denoising, local contrast and sharpening. This is classical local restoration, **not generative reconstruction**. Successful pictures are written as new `wNN_name.jpg` copies and join a priority queue so they play before normal rotation resumes. Source files are never overwritten.

### AI-assisted recommendation

Click the **sparkle icon at the bottom of the left sidebar** to open **AI picks**. With at least 20 library pictures the plugin:

1. computes local visual statistics (brightness, saturation, warmth, contrast, detail, palette and related features);
2. optionally sends **only filenames and those aggregate statistics** to the model currently configured in DSH for a short shared-theme summary and search queries. **Photos are never uploaded.** Without an available model, local summary rules and built-in queries are used;
3. searches public image results on Bing Images, filters irrelevant or unsafe URL targets, downloads candidates to a temporary directory, checks content type/size/source dimensions, deduplicates by SHA-256 and applies the local rotation/fit/classical enhancement pipeline.

A complete pool of **50 processed candidates** is published atomically. Failures keep the previous pool. The window shows 10 pictures at a time with source domain, `Style score N/100`, reasons and an explicit note that the number is a heuristic ranking score (55% local visual similarity + 45% title/theme overlap), not an AI confidence or accuracy value.

**Refresh picks** serves the next 10 from the same 50-item pool without downloading again; after all 50 have been shown, the next cycle is shuffled with score noise. **Re-analyze and fetch new picks** rebuilds the pool in the background (usually roughly 2–4 minutes, network-dependent).

### Preview, 30-minute trials and undo

Each recommendation has an **Apply** button directly below its picture. The thumbnail opens a large preview on click/double-click (or from the focused button with Enter/Space). The preview has a close button, Escape support and a masked-out focus trap.

- **Apply** copies the processed candidate to a stable file in the trial directory and sets it as the current Windows wallpaper. If an automatic rotation task was running, it is temporarily disabled so it cannot replace the trial early.
- The trial lasts **30 minutes** by default. A persistent strip below the recommendation title bar shows the countdown, the original wallpaper name, the expiry rule, and **Undo apply**. The large preview also shows the countdown.
- **Undo apply** before expiry restores the previous wallpaper, removes the trial copy and state, and re-enables a task that this trial held. If the original file is missing, undo refuses; if the desktop was changed another way, undo never overwrites the newer picture.
- If the trial is **not undone**, at expiry the plugin copies the processed picture into the personal library as a new `wNN_rec_short_title.jpg`, advances the wallpaper index and switches to the next library picture, then restores the held rotation task. A trial on an originally paused or absent task never enables that task. A failure is rolled back and retried after 15 seconds without duplicating an admitted picture.

The admitted picture becomes a normal library member. Its pixels are not recompressed at admission.

### Consecutive applies

If another recommendation is applied while a trial is still active and not yet due, a **two-picture confirmation dialog** asks what to do with the previous one:

- **Add to rotation and try the new photo** admits the previous trial now as `wNN_rec_*.jpg`, then starts the new 30-minute trial. The admitted picture stays in the library even if the new trial is later undone.
- **Don't add; try the new photo** discards the previous trial when the replacement succeeds.
- **Cancel; keep the previous photo** changes nothing.

Escape or clicking the backdrop cancels. If the previous trial reaches its ordinary expiry while the prompt is pending, the prompt closes and the normal automatic admission outcome is shown. If the previous trial was already admitted during a failed switch, retrying does not ask again or create a duplicate.

## Installation

### From the DSH plugin market

After the package is listed, open **Plugins → Plugin market**, find **Wallpaper curator**, and install it. The package has no npm runtime dependencies and no install/build scripts.

### Directly from npm or a release archive

The package is `dsh-wallpaper-curator`. Install with the DSH plugin command for your profile, for example:

```text
dsh plugin add dsh-wallpaper-curator
```

To test an exact version immediately after publication, use `dsh-wallpaper-curator@0.6.0`. If installing a GitHub Release tarball, add the downloaded `.tgz` path or URL with the same command.

### Requirements

- Windows 10 or 11. Only the primary display and its logical resolution are supported.
- DeepSeek Harness `^0.3.0-rc.4`.
- Node.js 18+ (DSH supplies the runtime for plugin code).
- For local photo analysis/import and recommendation image processing: `python` on `PATH` (or `pythonExecutable` set to its path) with:
  - Pillow (tested 10.4.0)
  - opencv-python-headless (tested 4.10.0.84)
  - NumPy (tested 1.24.4)
- For online recommendations: network access to public Bing Images pages and source websites. AI summaries additionally need a model configured in DSH. No external account is required by the plugin itself.

If Python or a package is missing, uploads/import/recommendation processing report an error; pure wallpaper rotation and applying an already processed recommendation do not need Python. There is no automatic pip installation.

## Configuration

The bundled `cordis.patch.yml` contains only generic defaults and no machine-specific paths. Override keys in your DSH profile patch if needed:

| Key | Default | Purpose |
|---|---|---|
| `wallpaperDir` | `%USERPROFILE%\Pictures\Wallpapers` | Library folder containing `wNN_name.jpg` |
| `dataDir` | `%LOCALAPPDATA%\dsh-wallpaper-curator` | State, logs, queues, uploads, previews, trial copies and runtime scripts |
| `importDir` | `<dataDir>\inbox` | Folder scanned when `paths` is omitted |
| `taskName` | `WallpaperCuratorRotate` | Dedicated Windows Task Scheduler task name (letters, digits, `_`, `-`, `.`) |
| `defaultIntervalMinutes` | `30` | Interval used if the plugin creates its own task (1–1440) |
| `pythonExecutable` | `python` | Python executable for image analysis/processing |
| `imageScript` | bundled `image_pipeline.py` | Image pipeline script; normally no need to change |
| `useAiRecommendations` | `true` | Set `false` to skip model calls and use local summary/query rules |

The public default task name is **`WallpaperCuratorRotate`**, distinct from the original author's personal task. The plugin creates it only when you enable rotation and no such task exists. Importing photos can switch an existing task with this name to the bundled priority-aware runner while preserving its triggers, interval and user; a missing task is never created by import alone.

Uploads and recommendation previews are served only from their dedicated data subdirectories through same-origin routes under `/wallpaper-curator/api`. No telemetry is sent by this plugin.

## Agent tool

The plugin registers the `wallpaper_curator` tool with the same operations as the UI.

| Action | Parameters | Effect |
|---|---|---|
| `status` / `refresh` | — | Current wallpaper, library, task, interval, queue and recent activity |
| `next` / `previous` | — | Switch using priority queue state and shared index |
| `select` | `name` or `index` | Set a library picture immediately |
| `interval` | `minutes` 1–1440 | Update task interval and saved setting |
| `pause` / `resume` | — | Disable/enable automatic rotation; `resume` can create the dedicated task |
| `analyze` / `import` | paths, watermark specs, rotation/fit/focus/enhance | Local photo analysis/import pipeline |
| `recommend_status` | — | Library/model status, pool count, current 10 picks, trial countdown/outcome |
| `recommend_build` | — | Rebuild the 50-candidate recommendation pool |
| `recommend_refresh` | — | Serve the next 10 from the pool |
| `recommend_apply` | `id`, optional `previousDecision` | Start a 30-minute trial; when replacing an active trial, `previousDecision` must be `admit` or `discard` after asking the user |
| `recommend_undo` | — | Early undo; an expired trial wins over undo and is admitted instead |

## Privacy, third-party content and limits

- Photos analyzed locally are not uploaded. Optional model input is limited to library filenames and aggregate visual statistics for summary/query generation.
- Public recommendations are located through Bing Images result pages and downloaded directly from their source hosts. The plugin rejects loopback/private-network URLs and oversized/non-image responses. Availability, relevance and source-site behavior can change and cannot be guaranteed.
- Recommended images remain the property of their original authors. Source domains are displayed and the UI explains that they are for personal wallpaper selection, not commercial redistribution. You are responsible for how you use downloaded pictures. Downloaded images are never bundled in this package or its recommendations pool shipped here.
- Watermark detection is only a visual hint. Verify regions before removal; inpainting can leave artifacts on complex textures. Classical enhancement cannot recover information absent from the source.
- Recommendation scores are heuristic ranking values, not model confidence.
- The 30-minute timer runs in the DSH plugin process and stores its deadline on disk. If DSH is closed during a trial, the trial picture stays on the desktop; when the plugin starts again and the deadline has passed, it performs the overdue admission/switch then. It does not create a separate watchdog task.
- Disabling or uninstalling the plugin does not delete your library, data directory, or an existing Windows scheduled task. Pause rotation first if you plan to remove the plugin; scripts already copied to `dataDir\runtime` allow an existing task to keep running until you disable/delete it.

## Development and verification

```powershell
node --check index.js
node --check core.js
node --check windows.js
node --check images.js
node --check recommend.js
node --check preview.js
node --check client.js
node --test test/core.test.mjs test/recommend.test.mjs test/preview.test.mjs
python -X utf8 -m unittest discover -s test -p "test_image_pipeline.py" -v
node scripts/check-release.mjs
```

Node tests cover rotation/index/queue/migration/rollback, recommendation scoring and ranking, trial expiry/admission/retry/undo/idempotence, consecutive-apply decisions, legacy trial migration, and registry-independent timestamp behavior. Python tests cover watermark-restricted repair, PSNR improvements, EXIF/orientation, target-size fitting, classical enhancement and style vectors.

For a reproducible release archive, run `npm run pack:release` (or `npm pack`); `prepack` runs `scripts/check-release.mjs` first. See [RELEASING.md](RELEASING.md) for publishing, GitHub Release and market-submission steps.

## Files

- `index.js` — DSH Host entry, HTTP routes, tool definition, model advisor.
- `core.js` — library/index rotation, import rollback, recommendation admission/expiry.
- `windows.js` — PowerShell/Win32/task scheduler backend.
- `images.js`, `image_pipeline.py` — local image processing bridge and Python/OpenCV pipeline.
- `recommend.js` — local style features, search/download/filter/dedupe and persistent pool.
- `preview.js` — reversible desktop trial state, stable copies, countdown/deadline and outcomes.
- `client.js` — DSH Web client sidebar entries, manager, preview, trial bar and confirmation dialog.
- `locale/*.json`, `icon.svg`, `docs/` — market display metadata and original illustration.

## License

Plugin source code is released under the [MIT License](LICENSE). Third-party wallpaper images downloaded at runtime are not covered by this license and remain their authors' property.
