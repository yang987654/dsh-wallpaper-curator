# Security and privacy

Wallpaper curator is a local Windows utility that runs inside DeepSeek Harness. It has no runtime npm dependencies and does not download or execute executables from wallpaper websites.

## What the plugin runs locally

- `python` (or the configured `pythonExecutable`) with the bundled `image_pipeline.py` for local photo analysis, classical enhancement, inpainting of user-confirmed watermark regions, and recommendation processing.
- PowerShell and Windows Task Scheduler tools to set the primary-screen wallpaper, inspect or configure its dedicated task, and switch an existing task to the generated priority-aware runner.
- The Python `opencv-python-headless` and Pillow libraries installed by the user.

The plugin creates its PowerShell runner/launcher files under `<dataDir>/runtime`. Do not delete that folder while a Windows task still points at it.

## Network and data egress

- Library photos and uploaded files are processed locally and are not uploaded.
- When AI recommendations are enabled, the plugin can send the configured DSH model only library filenames and aggregate numeric visual statistics. It does not send image pixels to the model.
- Recommendation search and download requests go to public Bing Images result pages and image source hosts. The downloader accepts only http(s) URLs, rejects loopback/private/link-local targets, validates DNS results, limits response size and validates image content. This is not a general-purpose SSRF boundary for a hostile network; run it on a trusted personal machine.
- Optional model usage follows the DSH model provider's own terms and network behavior.

## Local files and OS changes

- The plugin only reads library files matching `wNN_name.jpg` and never overwrites source photos.
- It can add `wNN_name.jpg` / `wNN_rec_*.jpg` files, change the current wallpaper, update `.wallpaper_index`, and create/update Windows scheduled tasks using the configured `taskName`.
- Public defaults use the dedicated task name `WallpaperCuratorRotate`, data directory `%LOCALAPPDATA%\dsh-wallpaper-curator`, and library `%USERPROFILE%\Pictures\Wallpapers`.
- Same-origin HTTP routes live under `/wallpaper-curator/api`. Upload and recommendation-preview routes read only from their dedicated data directories.

## Disabling and uninstalling

Disabling or removing the plugin does not automatically delete its library files, data directory, uploads, recommendation pool, or an installed Windows scheduled task. Pause rotation and remove the task explicitly if you want it to stop. See the README for details.

## Reporting a vulnerability

Please do not publish working exploit details in a public issue. Use the repository's private vulnerability reporting / Security Advisory channel on GitHub and include the affected version, reproduction steps, and impact. If private reporting is not enabled on the repository yet, open a minimal issue asking the maintainer to enable a private channel without disclosing sensitive details.
