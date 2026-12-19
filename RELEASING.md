# Releasing Wallpaper curator

This repository is the public package `dsh-wallpaper-curator`. It is not tied to the original author's private profile or local paths. Publishing is intentionally a manual step: nothing in the repository logs in, pushes, creates releases or opens pull requests automatically.

## 0. One required identity input

The package currently omits `repository`, `homepage` and `bugs` because the owner's GitHub username is not stored in source control. On a clean checkout, fill it with:

```powershell
node scripts/finalize-release.mjs --owner YOUR_GITHUB_USERNAME
```

Optional: `--repo NAME`, `--author "Display Name"`, `--no-tarball`.

This updates `package.json` and creates:

- `submission/data/plugins/YOUR_GITHUB_USERNAME__dsh-wallpaper-curator.yml` — the **only** file to add to the market index repository;
- `submission/PR_BODY.md` — a ready-to-edit pull request description.

If you plan to publish on npm as well as GitHub Releases, keep the generated entry as-is: the market prefers the npm package and can also use the release asset. If you do **not** attach a release asset, rerun with `--no-tarball` or remove the `tarball:` line from the generated YAML.

## 1. Create and push the public repository

1. Create a public GitHub repository named `dsh-wallpaper-curator` under your account. Do not upload the private `dsh-wallpaper-studio` checkout or its data directory.
2. From this directory:

   ```powershell
   git init
   git add .
   git commit -m "Initial public release: Wallpaper curator 0.6.0"
   git branch -M main
   git remote add origin https://github.com/YOUR_GITHUB_USERNAME/dsh-wallpaper-curator.git
   git push -u origin main
   ```

3. Add the topic **`dsh-plugin`** to the repository (About → Topics).
4. Confirm the About description and link are set; the marketplace review reads the real repository.

The directory submission process requires repositories to be at least one day old, contain real working code, and be actively maintained. Keep this repository public and maintain it after submission.

## 2. Run checks and build the release archive

```powershell
node --check index.js
node --test test/core.test.mjs test/recommend.test.mjs test/preview.test.mjs
python -X utf8 -m unittest discover -s test -p "test_image_pipeline.py" -v
npm run check
npm run pack:release
```

`npm run pack:release` runs release hygiene, then produces under `release/`:

- `dsh-wallpaper-curator-0.6.0.tgz` — versioned asset;
- `dsh-wallpaper-curator.tgz` — stable version-free asset for `releases/latest/download/…`;
- `SHA256SUMS.txt`.

`release/*.tgz` and the checksum file are ignored by git but are the files to upload to the GitHub Release. Do not commit them to the repository.

## 3. Publish (choose at least one path)

### A. npm (preferred by the DSH market)

The name `dsh-wallpaper-curator` was available on the npm registry when this release was prepared (2026-12-19). Check again before publishing.

```powershell
npm login
npm whoami
npm publish --access public
```

The package has no dependencies or install scripts. New npm packages can briefly appear as a placeholder (`0.0.0-stage`) or have an unavailable tarball immediately after the first publish. Before submitting to the market, confirm:

```powershell
npm view dsh-wallpaper-curator@0.6.0 version dist.tarball
```

Both a matching version and a downloadable tarball must exist. Mirror caches may lag behind npm.

### B. GitHub Release tarball (no npm account required)

1. Create tag `v0.6.0` and push it.
2. Create a GitHub Release for `v0.6.0`.
3. Attach `dsh-wallpaper-curator.tgz` (version-free) and the versioned `.tgz` plus `SHA256SUMS.txt`.
4. Keep the `tarball:` URL as:

   `https://github.com/YOUR_GITHUB_USERNAME/dsh-wallpaper-curator/releases/latest/download/dsh-wallpaper-curator.tgz`

   The filename must stay version-free for `latest/download`; otherwise pin the URL to the tag.

If you publish both, the DSH market will prefer npm and can fall back to the GitHub Release asset.

## 4. Smoke-test the actual published artifact

Before submitting, install the exact version into a clean DSH profile, not just your original working profile:

```powershell
dsh plugin --profile dsh-wallpaper-curator-test add dsh-wallpaper-curator@0.6.0
```

For a tarball-only release, add the downloaded tarball path or release URL instead. Start that profile, verify the plugin's title, icon, detail illustration, sidebar entries and a read-only status query. Restore or remove only the temporary test profile afterwards. A marketplace listing is not a substitute for this check.

## 5. Submit to the DSH plugin directory

The in-app market reads its list from [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin). As of the directory's contributing guide when this release was prepared, an entry is **one YAML file** at:

`data/plugins/<owner>__<repo>.yml`

Do not edit the generated README files and do not add entries to the market application repository.

1. Fork `awesome-dsh-plugin/awesome-dsh-plugin`.
2. Add exactly the generated `submission/data/plugins/YOUR_GITHUB_USERNAME__dsh-wallpaper-curator.yml`.
3. Commit, push your fork branch, and open a PR against `main`. Put the generated `submission/PR_BODY.md` content in the PR description.
4. Make sure the GitHub repo is at least one day old, public, non-placeholder, uses topic `dsh-plugin`, and that the icon URL on `main` resolves to a raster image.
5. If CI or a reviewer requests changes, reply and push fixes to the same branch. The i18n description copy may be adjusted to match the final feature set.

Only a single new entry should be in this PR. After merge, the market and site rebuild from the directory automatically (usually within a day).

## Version bumps after release

For `0.6.1` or later:

1. Update `version` in `package.json` and `CHANGELOG.md`.
2. If asset naming/version references are pinned in generated files, update them; keep the version-free `dsh-wallpaper-curator.tgz` asset name for `latest/download`.
3. Run tests and `npm run pack:release`.
4. Publish a new npm version / GitHub Release.
5. No marketplace PR is needed for routine versions when the registry/release source can resolve the latest package; update the entry only if metadata changes.

## Manual/legal responsibilities

- You control the GitHub and npm accounts used for publication; never share passwords or one-time codes in this repository or chat.
- The source is MIT-licensed. Wallpaper images fetched from public sites at runtime are not included and remain their authors' property.
- The plugin is Windows-only and the 30-minute timer currently depends on the DSH process. Do not market it as a standalone or cross-platform application.
