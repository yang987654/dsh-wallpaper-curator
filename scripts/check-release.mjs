#!/usr/bin/env node
/**
 * Release hygiene checks with Node built-ins only. Runs on `prepack` and CI.
 * This is a packaging/consistency check, not a security audit.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const fail = (message) => errors.push(message);
const read = (relative) => fs.readFile(path.join(root, relative), 'utf8');
const exists = async (relative) => {
  try {
    await fs.access(path.join(root, relative));
    return true;
  } catch {
    return false;
  }
};

async function walk(relativeDir) {
  const full = path.join(root, relativeDir);
  const entries = await fs.readdir(full, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = path.posix.join(relativeDir.replaceAll('\\', '/'), entry.name);
    if (entry.isDirectory()) files.push(...await walk(rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files.sort();
}

async function publishedFiles(pkg) {
  const out = new Set();
  for (const entry of pkg.files || []) {
    const clean = entry.replaceAll('\\', '/');
    if (clean.includes('*')) {
      const [dir, pattern] = clean.split('/');
      const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*') + '$');
      for (const name of await fs.readdir(path.join(root, dir))) {
        if (re.test(name) && await exists(`${dir}/${name}`)) out.add(`${dir}/${name}`);
      }
    } else {
      const full = path.join(root, clean);
      let stat;
      try { stat = await fs.lstat(full); } catch { fail(`files entry is missing: ${entry}`); continue; }
      if (stat.isDirectory()) {
        for (const file of await walk(clean)) out.add(file);
      } else if (stat.isFile()) {
        out.add(clean);
      }
    }
  }
  return [...out].sort();
}

async function main() {
  const pkg = JSON.parse(await read('package.json'));
  if (pkg.name !== 'dsh-wallpaper-curator') fail('unexpected public package name');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version || '')) fail('package version must be semver');
  if (pkg.private === true) fail('package.json must not be private');
  if (pkg.license !== 'MIT') fail('license must be MIT');
  if (pkg.publishConfig?.access !== 'public') fail('publishConfig.access must be public');
  if (!pkg.dsh?.bundle?.patch) fail('dsh.bundle.patch is required for market installation');
  if (pkg.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be web');
  if (!Array.isArray(pkg.files) || !pkg.files.includes('preview.js') || !pkg.files.includes('docs')) fail('files must include preview.js and docs');
  if (!(await exists('LICENSE'))) fail('LICENSE is missing');
  if (pkg.scripts?.prepack !== 'node scripts/check-release.mjs') fail('prepack must run release checks');

  const patch = await read(pkg.dsh.bundle.patch);
  if (!patch.includes(`name: ${pkg.name}`) || !patch.includes('id: wallpaper-curator')) fail('cordis.patch.yml does not register the public package and row id');
  if (/C:\\Users\\|C:\/Users\//i.test(patch)) fail('cordis.patch.yml contains a personal absolute path');

  const files = await publishedFiles(pkg);
  for (const required of ['index.js', 'core.js', 'windows.js', 'images.js', 'image_pipeline.py', 'recommend.js', 'preview.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'assets/icon-180.png', 'locale/zh.json', 'locale/en.json', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'LICENSE']) {
    if (!files.includes(required)) fail(`published file list is missing ${required}`);
  }
  if (files.some((file) => file.startsWith('test/') || file.startsWith('release/'))) fail('tests and release archives must not be packed');

  const forbiddenText = [/C:\\Users\\lds15/i, /C:\/Users\/lds15/i, /@local\/wallpaper-studio/i, /WALLPAPER-STUDIO-TEST-SECRET/];
  for (const file of files) {
    if (!/\.(?:js|mjs|json|yml|yaml|md|svg|py|pyi|txt)$/i.test(file)) continue;
    const content = await read(file);
    for (const pattern of forbiddenText) if (pattern.test(content)) fail(`${file} contains forbidden private text ${pattern}`);
    if (/C:\\Users\\[^%]/i.test(content)) fail(`${file} contains a hard-coded Windows user path`);
  }

  const client = await read('client.js');
  if (!client.includes(`id: '${pkg.name}'`)) fail('client module id must equal package name');
  if (!client.includes("const API = '/wallpaper-curator/api';")) fail('client API prefix must be /wallpaper-curator/api');
  if (!client.includes("const NS = 'wallpaper-curator';")) fail('client locale namespace must be wallpaper-curator');

  const index = await read('index.js');
  if (!index.includes("export const name = 'wallpaper-curator';")) fail('host plugin name mismatch');
  if (!index.includes("export const PREFIX = '/wallpaper-curator';")) fail('host API prefix mismatch');
  if (!index.includes("name: 'wallpaper_curator'")) fail('agent tool must be named wallpaper_curator');
  if (!index.includes("config.taskName || 'WallpaperCuratorRotate'")) fail('public default task name must be WallpaperCuratorRotate');
  if (!index.includes("'dsh-wallpaper-curator')")) fail('public default data directory must be dsh-wallpaper-curator');
  if (!(await read('core.js')).includes("options.taskName || 'WallpaperCuratorRotate'")) fail('manager default task name mismatch');
  if (!(await read('windows.js')).includes("options.taskName || 'WallpaperCuratorRotate'")) fail('backend default task name mismatch');

  for (const localeFile of ['locale/zh.json', 'locale/en.json']) {
    const locale = JSON.parse(await read(localeFile));
    if (!locale.meta?.title || !locale.meta?.description) fail(`${localeFile} lacks title or description`);
    if (!locale.meta?.detail) fail(`${localeFile} must declare meta.detail`);
    const detailText = await read(locale.meta.detail);
    const lines = detailText.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length !== 1 || !/^!\[[^\]]+\]\([^)]+\)$/.test(lines[0])) fail(`${locale.meta.detail} must contain exactly one markdown image line`);
    const image = /\(([^)]+)\)/.exec(lines[0] || '')?.[1];
    if (!image || !(await exists(path.posix.join(path.posix.dirname(locale.meta.detail), image)))) fail(`${locale.meta.detail} image does not exist`);
  }

  for (const svgFile of ['icon.svg', 'docs/preview.svg']) {
    if (!(await exists(svgFile))) { fail(`${svgFile} missing`); continue; }
    const svg = await read(svgFile);
    if (!svg.trimStart().startsWith('<svg') || !/<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg) || !/viewBox="/.test(svg)) fail(`${svgFile} is not a self-contained SVG`);
    if (/<\s*(script|style|foreignObject|text)\b|\son[a-z]+\s*=|(?:xlink:)?href\s*=\s*["'](?:https?:|data:|javascript:)/i.test(svg)) fail(`${svgFile} contains disallowed SVG content`);
  }
  const icon = await fs.stat(path.join(root, 'icon.svg'));
  if (icon.size > 256 * 1024) fail('icon.svg exceeds 256 KiB');
  const rasterIcon = await fs.readFile(path.join(root, 'assets/icon-180.png'));
  if (rasterIcon.length < 100 || rasterIcon.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') fail('assets/icon-180.png is not a PNG');
  if (rasterIcon.readUInt32BE(16) !== 180 || rasterIcon.readUInt32BE(20) !== 180) fail('assets/icon-180.png must be 180×180 for the market tile');

  if (errors.length) {
    console.error(`Release checks failed (${errors.length}):`);
    for (const error of errors) console.error(` - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Release checks passed: ${pkg.name}@${pkg.version}, ${files.length} published files, MIT license, generic defaults, localized metadata and self-contained artwork.`);
}

await main();
