# Market submission materials

The DSH plugin market reads the curated directory repository
[`awesome-dsh-plugin/awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin).
Its contributing guide currently accepts **one YAML file per repository** under
`data/plugins/<owner>__<repo>.yml`; the large READMEs are generated and must not be
edited by hand.

After you provide your GitHub username in the release checkout, run:

```powershell
node scripts/finalize-release.mjs --owner YOUR_GITHUB_USERNAME
```

This creates the exact entry at `submission/data/plugins/<owner>__dsh-wallpaper-curator.yml`
and a PR description at `submission/PR_BODY.md`. The package manifest is also updated
with repository/homepage/bugs URLs. Never commit a different person's username.

## Entry shape

```yaml
url: https://github.com/OWNER/dsh-wallpaper-curator
name: OWNER/dsh-wallpaper-curator
category: ui
icon: https://raw.githubusercontent.com/OWNER/dsh-wallpaper-curator/main/assets/icon-180.png
description:
  en: Windows wallpaper rotation manager with local photo preparation, AI-assisted wallpaper recommendations and reversible 30-minute desktop trials.
  zh: Windows 壁纸轮播管理，支持本地照片处理、AI 辅助推荐和可撤销的 30 分钟桌面试用。
tarball: https://github.com/OWNER/dsh-wallpaper-curator/releases/latest/download/dsh-wallpaper-curator.tgz
```

`icon` must point to the raster PNG on `main`, not the SVG used by DSH itself.
If you publish only to npm, remove `tarball:` or rerun `finalize-release.mjs --no-tarball`.
If you attach no release asset, the `tarball` URL must not be left in the entry.

## Before opening the PR

- repository is public, contains real source/tests, and is at least one day old;
- topic `dsh-plugin` is set on the repository;
- npm `latest` or the GitHub Release tarball is actually downloadable;
- `scripts/check-release.mjs` passes and tests pass;
- only your one new YAML file is changed in the directory PR;
- screenshots/claims match actual behavior (Windows only, timer depends on DSH process,
  Python/OpenCV needed for image processing, public-site availability not guaranteed).

Do not open a directory-entry PR until the repository URL and icon/tarball URLs are live;
CI checks those public URLs.
