#!/usr/bin/env node
/**
 * Build reproducible npm tarballs in release/:
 *  - dsh-wallpaper-curator-<version>.tgz (versioned GitHub Release asset)
 *  - dsh-wallpaper-curator.tgz           (stable latest/download asset)
 *  - SHA256SUMS.txt
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseDir = path.join(root, 'release');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const versionedName = `${pkg.name}-${pkg.version}.tgz`;
const stableName = `${pkg.name}.tgz`;

await fs.mkdir(releaseDir, { recursive: true });
for (const name of [versionedName, stableName, 'SHA256SUMS.txt']) {
  await fs.rm(path.join(releaseDir, name), { force: true });
}

const check = spawnSync(process.execPath, [path.join(root, 'scripts', 'check-release.mjs')], { cwd: root, stdio: 'inherit' });
if (check.status !== 0) process.exit(check.status || 1);

let result;
if (process.env.npm_execpath && /\.c?js$/i.test(process.env.npm_execpath)) {
  result = spawnSync(process.execPath, [process.env.npm_execpath, 'pack', '--pack-destination', releaseDir], { cwd: root, stdio: 'inherit' });
} else {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  result = spawnSync(npm, ['pack', '--pack-destination', releaseDir], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
}
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);

const versioned = path.join(releaseDir, versionedName);
await fs.access(versioned);
await fs.copyFile(versioned, path.join(releaseDir, stableName));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const files = [versionedName, stableName];
const sums = [];
for (const name of files) {
  const content = await fs.readFile(path.join(releaseDir, name));
  sums.push(`${sha256(content)}  ${name}`);
}
await fs.writeFile(path.join(releaseDir, 'SHA256SUMS.txt'), sums.join('\n') + '\n', 'utf8');

const list = spawnSync('tar', ['-tzf', versioned], { encoding: 'utf8' });
if (list.status !== 0) {
  console.error('The tarball was created but could not be listed with tar:', list.error?.message || list.stderr);
  process.exit(1);
}
const members = list.stdout.split(/\r?\n/).filter(Boolean);
for (const required of ['package/package.json', 'package/index.js', 'package/client.js', 'package/cordis.patch.yml', 'package/LOCALE/zh.json'.replace('LOCALE', 'locale'), 'package/docs/preview.svg', 'package/LICENSE', 'package/README.md']) {
  if (!members.includes(required)) {
    console.error(`Packed tarball is missing expected member ${required}`);
    process.exit(1);
  }
}
if (members.some((name) => name.startsWith('package/test/') || name.startsWith('package/release/'))) {
  console.error('Packed tarball unexpectedly includes tests or release archives');
  process.exit(1);
}
console.log(`Created ${versionedName} (${members.length} files) and ${stableName}.`);
for (const line of sums) console.log(line);
