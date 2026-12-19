#!/usr/bin/env node
/**
 * Fill the one required identity input (GitHub owner) into package metadata
 * and generate the single-file market submission entry + PR body.
 *
 * Usage:
 *   node scripts/finalize-release.mjs --owner YOUR_GITHUB_USERNAME
 *   node scripts/finalize-release.mjs --owner NAME --repo dsh-wallpaper-curator --author "Display Name" --no-tarball
 *
 * This script only edits local files. It never pushes, logs in, or publishes.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const owner = option('--owner');
const repo = option('--repo') || 'dsh-wallpaper-curator';
const author = option('--author');
const includeTarball = !args.includes('--no-tarball');
if (!owner || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) {
  console.error('Usage: node scripts/finalize-release.mjs --owner <valid GitHub username> [--repo dsh-wallpaper-curator] [--author "Name"] [--no-tarball]');
  process.exit(1);
}
if (!/^[A-Za-z0-9._-]+$/.test(repo)) {
  console.error('--repo contains unsupported characters');
  process.exit(1);
}

const packagePath = path.join(root, 'package.json');
const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
pkg.author = author || owner;
pkg.repository = { type: 'git', url: `git+https://github.com/${owner}/${repo}.git` };
pkg.homepage = `https://github.com/${owner}/${repo}#readme`;
pkg.bugs = { url: `https://github.com/${owner}/${repo}/issues` };
await fs.writeFile(packagePath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

const submissionDir = path.join(root, 'submission');
const entriesDir = path.join(submissionDir, 'data', 'plugins');
await fs.mkdir(entriesDir, { recursive: true });
const entryName = `${owner}__${repo}.yml`;
const lines = [
  `url: https://github.com/${owner}/${repo}`,
  `name: ${owner}/${repo}`,
  'category: ui',
  `icon: https://raw.githubusercontent.com/${owner}/${repo}/main/assets/icon-180.png`,
  'description:',
  '  en: Windows wallpaper rotation manager with local photo preparation, AI-assisted wallpaper recommendations and reversible 30-minute desktop trials.',
  '  zh: Windows 壁纸轮播管理，支持本地照片处理、AI 辅助推荐和可撤销的 30 分钟桌面试用。',
];
if (includeTarball) lines.push(`tarball: https://github.com/${owner}/${repo}/releases/latest/download/${pkg.name}.tgz`);
await fs.writeFile(path.join(entriesDir, entryName), lines.join('\n') + '\n', 'utf8');

const prBody = `## Add ${owner}/${repo} to the directory

This PR adds one entry for **Wallpaper curator**, a Windows-only DeepSeek Harness plugin for wallpaper rotation, local photo preparation, AI-assisted recommendations, reversible 30-minute desktop trials and automatic admission into rotation.

- Repository: https://github.com/${owner}/${repo}
- Installable package: \`${pkg.name}@${pkg.version}\`
- Category: \`ui\`
- Icon: GitHub-hosted 180 px raster generated from the plugin's own original vector artwork
${includeTarball ? `- Prebuilt release asset: https://github.com/${owner}/${repo}/releases/latest/download/${pkg.name}.tgz (version-free filename for latest/download)\n` : ''}
### Checks for reviewers

- \`package.json\` declares \`dsh.bundle.patch\` and \`dsh.client.platform=web\`; the package has no install-time or build scripts and no runtime npm dependencies.
- Real features are implemented in the repo: Windows scheduler backend, local Python/OpenCV image pipeline, recommendation pool, persistent trial/expiry state and DSH Host/Client integration.
- Defaults are generic and no personal paths are included; the scheduled task default is \`WallpaperCuratorRotate\`.
- Tests: Node 37 passed; Python 7 passed. \`npm run check\` validates manifest, published file list, locale metadata, image details and privacy hygiene.
- Private asset/expression boundaries, third-party wallpaper copyright notice and no-photo-upload behavior are documented in README and SECURITY.md.
${includeTarball ? '- Attach the prebuilt version-free `.tgz` to the GitHub Release v' + pkg.version + ' before merging so the optional tarball link is live.\n' : ''}
The repository uses the \`dsh-plugin\` topic. Please let me know if the category or description should be adjusted.
`;
await fs.writeFile(path.join(submissionDir, 'PR_BODY.md'), prBody, 'utf8');
console.log(`Updated package.json for ${owner}/${repo}.`);
console.log(`Wrote submission/data/plugins/${entryName}`);
console.log('Wrote submission/PR_BODY.md');
