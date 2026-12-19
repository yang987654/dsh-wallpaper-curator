## Add yang987654/dsh-wallpaper-curator to the directory

This PR adds one entry for **Wallpaper curator**, a Windows-only DeepSeek Harness plugin for wallpaper rotation, local photo preparation, AI-assisted recommendations, reversible 30-minute desktop trials and automatic admission into rotation.

- Repository: https://github.com/yang987654/dsh-wallpaper-curator
- Installable package: `dsh-wallpaper-curator@0.6.0`
- Category: `ui`
- Icon: GitHub-hosted 180 px raster generated from the plugin's own original vector artwork
- Prebuilt release asset: https://github.com/yang987654/dsh-wallpaper-curator/releases/latest/download/dsh-wallpaper-curator.tgz (version-free filename for latest/download)

### Checks for reviewers

- `package.json` declares `dsh.bundle.patch` and `dsh.client.platform=web`; the package has no install-time or build scripts and no runtime npm dependencies.
- Real features are implemented in the repo: Windows scheduler backend, local Python/OpenCV image pipeline, recommendation pool, persistent trial/expiry state and DSH Host/Client integration.
- Defaults are generic and no personal paths are included; the scheduled task default is `WallpaperCuratorRotate`.
- Tests: Node 37 passed; Python 7 passed. `npm run check` validates manifest, published file list, locale metadata, image details and privacy hygiene.
- Private asset/expression boundaries, third-party wallpaper copyright notice and no-photo-upload behavior are documented in README and SECURITY.md.
- Attach the prebuilt version-free `.tgz` to the GitHub Release v0.6.0 before merging so the optional tarball link is live.

The repository uses the `dsh-plugin` topic. Please let me know if the category or description should be adjusted.
