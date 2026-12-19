## Submission

- [x] I added **one file** at `data/plugins/yang987654__dsh-wallpaper-curator.yml` — this PR contains no other directory changes.
- [x] My repository's `package.json` declares **`dsh.bundle`** (`./cordis.patch.yml`) as well as `dsh.client` for the browser UI.
- [ ] My repo is at least **1 day old** — created 2026-12-19 15:21 Beijing time; tick this when opening the PR after 2026-12-20 15:21.
- [x] `category: ui` is appropriate for the sidebar manager, preview and dialogs.
- [x] The descriptions state only functionality, with no superlatives or marketing claims.
- [x] My repo has the **`dsh-plugin`** topic.

### What it does

**Wallpaper curator** is a Windows-only DeepSeek Harness plugin for wallpaper rotation, local photo preparation, AI-assisted wallpaper recommendations, reversible 30-minute desktop trials and automatic admission into rotation.

- Repository: https://github.com/yang987654/dsh-wallpaper-curator
- Version: `0.6.0`
- Category: `ui`
- Icon: GitHub-hosted 180 px PNG raster generated from the plugin's own original vector artwork
- Prebuilt release asset: https://github.com/yang987654/dsh-wallpaper-curator/releases/latest/download/dsh-wallpaper-curator.tgz (version-free filename for `latest/download`)

### Reviewer notes

- The package has no runtime npm dependencies and no install-time or build scripts; `dsh.bundle.patch` points to the bundled `cordis.patch.yml`.
- Working features are implemented in the repo: Windows scheduler backend, local Python/OpenCV image pipeline, recommendation search/download/dedupe and persistent 50-item pool, persistent trial/expiry state and DSH Host/Client integration.
- Defaults are generic and contain no personal paths; the default task name is `WallpaperCuratorRotate`, library is `%USERPROFILE%\Pictures\Wallpapers`, and data is `%LOCALAPPDATA%\dsh-wallpaper-curator`.
- Tests: Node 37 passed; Python 7 passed. `npm run check` validates the manifest, published file list, locale metadata, detail image and privacy hygiene.
- The GitHub Release `v0.6.0` is published with the version-free `.tgz`, versioned `.tgz` and `SHA256SUMS.txt`; the tarball link has been verified to return the asset.
- The plugin is Windows-only; photo processing requires local Python 3 with Pillow, OpenCV and NumPy; the 30-minute timer depends on the DSH process and catches up on next start. These limits and the third-party wallpaper copyright notice are documented in README and SECURITY.md.
