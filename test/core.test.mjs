import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ACTIONS,
  WallpaperManager,
  normalizeInterval,
  parseIsoDurationMinutes,
  stepIndex,
} from '../core.js';

class FakeBackend {
  constructor() {
    this.wallpaperPath = null;
    this.task = { exists: false };
    this.calls = [];
    this.failSet = false;
    this.failManagedRunner = false;
  }

  async screenSize() {
    return { width: 1707, height: 1067 };
  }

  async readState() {
    return { wallpaperPath: this.wallpaperPath, task: this.task.exists ? { ...this.task } : { exists: false } };
  }

  async setWallpaper(fullPath) {
    this.calls.push(['setWallpaper', fullPath]);
    if (this.failSet) throw new Error('simulated set failure');
    this.wallpaperPath = fullPath;
  }

  async setTaskEnabled(enabled) {
    this.calls.push(['setTaskEnabled', enabled]);
    if (!this.task.exists) throw new Error('task missing');
    this.task.enabled = enabled;
    this.task.state = enabled ? 'Ready' : 'Disabled';
  }

  async setTaskInterval(minutes) {
    this.calls.push(['setTaskInterval', minutes]);
    if (!this.task.exists) throw new Error('task missing');
    this.task.interval = `PT${minutes}M`;
  }

  async ensureTask(minutes) {
    this.calls.push(['ensureTask', minutes]);
    this.task = { exists: true, enabled: true, state: 'Ready', interval: `PT${minutes}M`, lastTaskResult: 267011, managedRunner: true };
  }

  async ensureManagedRunner() {
    this.calls.push(['ensureManagedRunner']);
    if (this.failManagedRunner) throw new Error('simulated runner migration failure');
    if (this.task.exists) this.task.managedRunner = true;
    return { taskExists: this.task.exists, managedRunner: this.task.exists };
  }
}

class FakeImagePipeline {
  constructor() {
    this.calls = [];
    this.fail = false;
  }

  async analyze(files, options) {
    this.calls.push(['analyze', files, options]);
    return {
      ok: true,
      items: files.map((file, index) => ({
        ok: true,
        sourcePath: file,
        width: 1400,
        height: 900,
        format: 'PNG',
        exifOrientation: 1,
        suggestedRotation: 'none',
        sharpnessEstimate: 82.5,
        noiseEstimate: 1.2,
        hasWatermark: index === 0,
        watermarkCandidates: index === 0 ? [{ x: 900, y: 720, width: 320, height: 44, confidence: 0.8, autoApply: false }] : [],
        previewPath: path.join(options.dataDir, 'previews', `${index}.jpg`),
      })),
    };
  }

  async process(items, options) {
    this.calls.push(['process', items, options]);
    if (this.fail) throw new Error('simulated image processing failure');
    const results = [];
    let number = options.startNumber;
    for (const item of items) {
      const stem = path.basename(item.path).replace(/\.[^.]+$/, '').toLowerCase();
      const outputName = `w${String(number).padStart(2, '0')}_${stem}.jpg`;
      const outputPath = path.join(options.outputDir, outputName);
      await fs.writeFile(outputPath, `fake jpeg ${outputName}`);
      results.push({
        ok: true,
        sourcePath: item.path,
        outputName,
        outputPath,
        outputBytes: 100,
        targetWidth: options.targetWidth,
        targetHeight: options.targetHeight,
        watermarks: {
          mode: item.watermarks?.mode || 'auto',
          source: item.watermarks?.regions ? 'explicit' : 'needs-visual-confirmation',
          removed: Array.isArray(item.watermarks?.regions),
          removal: { regions: item.watermarks?.regions || [], changedAreaPercent: 0.42 },
        },
        rotation: { requested: options.rotation, applied: 'ccw' },
        fit: { mode: options.fit, upscaleFactor: 1.52 },
        enhancement: { sharpnessBefore: 33.1, sharpnessAfter: 71.4, denoise: 'bilateral-light', contrast: 'clahe-light', unsharpAmount: 0.57 },
      });
      number += 1;
    }
    return { ok: true, items: results };
  }
}

async function fixture(options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaper-studio-test-'));
  const libraryDir = path.join(root, 'library');
  const dataDir = path.join(root, 'data');
  await fs.mkdir(libraryDir, { recursive: true });
  for (const name of ['w01_one.jpg', 'w02_two.JPG', 'w10_ten_words.jpg', 'notes.txt', 'x01_bad.jpg', 'w100_too_many_digits.jpg']) {
    await fs.writeFile(path.join(libraryDir, name), name);
  }
  const backend = new FakeBackend();
  const imagePipeline = new FakeImagePipeline();
  const manager = new WallpaperManager({
    wallpaperDir: libraryDir,
    dataDir,
    taskName: 'WallpaperRotate',
    defaultIntervalMinutes: 30,
    imagePipeline,
    random: options.random || Math.random,
  }, backend);
  return { root, libraryDir, dataDir, backend, manager, imagePipeline };
}

test('pure helpers: duration, interval bounds, index stepping', () => {
  assert.equal(parseIsoDurationMinutes('PT30M'), 30);
  assert.equal(parseIsoDurationMinutes('PT23H59M'), 1439);
  assert.equal(parseIsoDurationMinutes('P1D'), 1440);
  assert.equal(parseIsoDurationMinutes(''), null);
  assert.equal(parseIsoDurationMinutes('not-a-duration'), null);
  assert.equal(normalizeInterval(15).ok, true);
  assert.equal(normalizeInterval('60').minutes, 60);
  assert.equal(normalizeInterval(0).ok, false);
  assert.equal(normalizeInterval(1441).ok, false);
  assert.equal(normalizeInterval(1.5).ok, false);
  assert.equal(normalizeInterval('').ok, false);
  assert.equal(stepIndex(0, null, 3, 1), 1);
  assert.equal(stepIndex(2, null, 3, 1), 0);
  assert.equal(stepIndex(0, null, 3, -1), 2);
  assert.equal(stepIndex(-1, 1, 3, 1), 2);
  assert.equal(stepIndex(-1, null, 3, 1), 0);
  assert.equal(ACTIONS.includes('status'), true);
  assert.equal(ACTIONS.includes('analyze'), true);
  assert.equal(ACTIONS.includes('import'), true);
});

test('library filters by wallpaper naming rule and sorts by name', async () => {
  const f = await fixture();
  const names = await f.manager.listImages();
  assert.deepEqual(names, ['w01_one.jpg', 'w02_two.JPG', 'w10_ten_words.jpg']);
  assert.equal(await f.manager.imagePath('../w01_one.jpg'), null);
  assert.equal(await f.manager.imagePath('notes.txt'), null);
  assert.equal(await f.manager.imagePath('w01_one.jpg'), path.join(f.libraryDir, 'w01_one.jpg'));
  await fs.rm(f.root, { recursive: true, force: true });
});

test('status, next/previous, and select keep both wallpaper and shared index in sync', async () => {
  const f = await fixture();
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'PT30M', nextRunTime: '2026-12-19T00:05:00.0000000+08:00', lastRunTime: null, lastTaskResult: 0, arguments: 'runner.vbs' };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');

  let snapshot = await f.manager.status();
  assert.equal(snapshot.images.length, 3);
  assert.equal(snapshot.current.index, 0);
  assert.equal(snapshot.rotation.enabled, true);
  assert.equal(snapshot.rotation.intervalMinutes, 30);
  assert.equal(snapshot.rotation.healthy, true);

  let result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal((await f.manager.readIndex()), 1);
  assert.equal(result.status.current.name, 'w02_two.JPG');
  assert.equal(result.status.current.index, 1);

  result = await f.manager.applyAction('previous');
  assert.equal(result.ok, true);
  assert.equal((await f.manager.readIndex()), 0);
  assert.equal(result.status.current.name, 'w01_one.jpg');

  result = await f.manager.applyAction('next');
  result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal((await f.manager.readIndex()), 2);
  assert.equal(result.status.current.name, 'w10_ten_words.jpg');

  result = await f.manager.applyAction('select', { name: 'w10_ten_words.jpg' });
  assert.equal(result.ok, true);
  assert.equal(result.status.current.index, 2);
  assert.equal(await f.manager.readIndex(), 2);

  result = await f.manager.applyAction('select', { index: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.status.current.name, 'w02_two.JPG');
  assert.equal(result.status.current.index, 1);

  result = await f.manager.applyAction('select', { name: 'not-there.jpg' });
  assert.equal(result.ok, false);
  assert.match(result.error, /没有在图库中找到/);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('paused task keeps current wallpaper and resume enables the same task', async () => {
  const f = await fixture();
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'PT30M', lastTaskResult: 0 };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');

  let result = await f.manager.applyAction('pause');
  assert.equal(result.ok, true);
  assert.equal(result.status.rotation.enabled, false);
  assert.equal(result.status.rotation.paused, true);
  assert.equal(result.status.current.name, 'w01_one.jpg');
  assert.equal(f.backend.calls.some(([name]) => name === 'setWallpaper'), false);

  result = await f.manager.applyAction('resume');
  assert.equal(result.ok, true);
  assert.equal(result.status.rotation.enabled, true);
  assert.equal(f.backend.calls.some(([name]) => name === 'ensureTask'), false);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('interval updates the task and persists settings, with invalid input rejected', async () => {
  const f = await fixture();
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'PT30M', lastTaskResult: 0 };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');

  let result = await f.manager.applyAction('interval', { minutes: 45 });
  assert.equal(result.ok, true);
  assert.equal(result.status.rotation.intervalMinutes, 45);
  assert.equal(f.backend.task.interval, 'PT45M');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.dataDir, 'settings.json'), 'utf8')), { version: 1, intervalMinutes: 45 });

  result = await f.manager.applyAction('interval', { minutes: 0 });
  assert.equal(result.ok, false);
  assert.match(result.error, /1–1440/);
  assert.equal(f.backend.task.interval, 'PT45M');

  result = await f.manager.applyAction('interval', { minutes: 1441 });
  assert.equal(result.ok, false);
  assert.equal((await f.manager.status()).rotation.intervalMinutes, 45);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('resume creates the bundled task when none exists and uses saved interval', async () => {
  const f = await fixture();
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');

  let result = await f.manager.applyAction('interval', { minutes: 15 });
  assert.equal(result.ok, true);
  assert.equal(result.status.rotation.installed, false);
  assert.equal(result.status.rotation.intervalMinutes, 15);
  assert.equal(f.backend.calls.some(([name]) => name === 'setTaskInterval'), false);

  result = await f.manager.applyAction('resume');
  assert.equal(result.ok, true);
  assert.deepEqual(f.backend.calls.find(([name]) => name === 'ensureTask'), ['ensureTask', 15]);
  assert.equal(result.status.rotation.installed, true);
  assert.equal(result.status.rotation.intervalMinutes, 15);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('failed wallpaper write does not advance the shared index', async () => {
  const f = await fixture();
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  f.backend.failSet = true;
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');
  const result = await f.manager.applyAction('next');
  assert.equal(result.ok, false);
  assert.match(result.error, /simulated set failure/);
  assert.equal(await f.manager.readIndex(), 0);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('an external wallpaper is reported without treating it as a library image', async () => {
  const f = await fixture();
  f.backend.wallpaperPath = 'C:\\Windows\\Web\\Wallpaper\\Windows\\img0.jpg';
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '1');
  const snapshot = await f.manager.status();
  assert.equal(snapshot.current.inLibrary, false);
  assert.equal(snapshot.current.name, 'img0.jpg');
  assert.equal(snapshot.index, 1);
  const result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal(result.status.current.name, 'w10_ten_words.jpg');
  await fs.rm(f.root, { recursive: true, force: true });
});

test('a failed platform read reports unknown task state instead of "not installed"', async () => {
  const f = await fixture();
  f.backend.readState = async () => { throw new Error('simulated read failure'); };
  const snapshot = await f.manager.status();
  assert.equal(snapshot.platformError, 'simulated read failure');
  assert.equal(snapshot.rotation.statusKnown, false);
  assert.equal(snapshot.rotation.installed, null);
  assert.equal(snapshot.rotation.paused, null);
  assert.equal(snapshot.rotation.intervalSource, 'unknown');
  assert.equal(snapshot.rotation.intervalKnown, false);
  assert.match(snapshot.rotation.error, /simulated read failure/);
  assert.deepEqual(snapshot.images, ['w01_one.jpg', 'w02_two.JPG', 'w10_ten_words.jpg']);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('an unparseable task interval is not presented as an actual task interval', async () => {
  const f = await fixture();
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'unexpected', lastTaskResult: 0 };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  const snapshot = await f.manager.status();
  assert.equal(snapshot.rotation.statusKnown, true);
  assert.equal(snapshot.rotation.installed, true);
  assert.equal(snapshot.rotation.intervalSource, 'unknown');
  assert.equal(snapshot.rotation.intervalKnown, false);
  assert.equal(snapshot.rotation.healthy, false);
  assert.equal(snapshot.rotation.intervalMinutes, 30);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('analyze reports watermark hints and suggested rotation without editing the library or wallpaper', async () => {
  const f = await fixture();
  const sources = path.join(f.root, 'sources');
  await fs.mkdir(sources, { recursive: true });
  const a = path.join(sources, 'a.png');
  const b = path.join(sources, 'b.png');
  await fs.writeFile(a, 'source-a');
  await fs.writeFile(b, 'source-b');
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');
  const before = await fs.readdir(f.libraryDir);
  const result = await f.manager.applyAction('analyze', { paths: [a, b] });
  assert.equal(result.ok, true);
  assert.equal(result.code, 'images.analyzed');
  assert.deepEqual(result.targetScreen, { width: 1707, height: 1067 });
  assert.equal(result.analysis.length, 2);
  assert.equal(result.analysis[0].hasWatermark, true);
  assert.equal(result.analysis[0].watermarkCandidates[0].autoApply, false);
  assert.match(result.message, /1 张有可疑水印提示/);
  assert.deepEqual(await fs.readdir(f.libraryDir), before);
  assert.equal(result.status.current.name, 'w01_one.jpg');
  assert.equal(f.backend.calls.some(([name]) => ['setWallpaper', 'ensureManagedRunner'].includes(name)), false);
  assert.match(f.imagePipeline.calls[0][2].dataDir, /data$/);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('import assigns next wNN names, migrates the runner, shows one shuffled new image now, plays all new images first, then resumes old rotation', async () => {
  const f = await fixture({ random: () => 0 });
  const sources = path.join(f.root, 'sources');
  await fs.mkdir(sources, { recursive: true });
  const inputs = ['a.png', 'b.png', 'c.png'].map((name) => path.join(sources, name));
  for (const file of inputs) await fs.writeFile(file, path.basename(file));
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'PT30M', lastTaskResult: 0, managedRunner: false, arguments: 'legacy.vbs' };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w02_two.JPG');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '1');

  let result = await f.manager.applyAction('import', {
    paths: inputs,
    watermarks: [{ path: inputs[0], mode: 'remove', regions: [[10, 20, 100, 30]] }],
    rotation: 'auto',
    fit: 'cover',
    focus: 'auto',
  });
  assert.equal(result.ok, true);
  assert.equal(result.code, 'import.ok');
  assert.equal(f.backend.task.managedRunner, true);
  assert.equal(f.backend.calls.some(([name]) => name === 'ensureManagedRunner'), true);
  assert.deepEqual(result.imported.map((item) => item.outputName), ['w11_a.jpg', 'w12_b.jpg', 'w13_c.jpg']);
  assert.deepEqual(result.priority.batch, ['w12_b.jpg', 'w13_c.jpg', 'w11_a.jpg']);
  assert.equal(result.priority.current, 'w12_b.jpg');
  assert.deepEqual(result.priority.pending, ['w13_c.jpg', 'w11_a.jpg']);
  assert.equal(result.priority.resumeAfter, 'w02_two.JPG');
  assert.equal(result.status.current.name, 'w12_b.jpg');
  assert.equal(result.status.current.index, 4);
  assert.equal(await f.manager.readIndex(), 4);
  assert.deepEqual(result.status.rotation.priorityQueue, ['w13_c.jpg', 'w11_a.jpg']);
  assert.equal(result.status.rotation.managedRunner, true);
  assert.equal(result.status.rotation.priorityCount, 2);
  assert.equal(result.imported[0].watermarks.removed, true);
  assert.equal(result.imported[1].watermarks.removed, false);
  assert.equal(result.targetScreen.width, 1707);
  assert.deepEqual(result.ignored, []);

  result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal(result.status.current.name, 'w13_c.jpg');
  assert.deepEqual(result.status.rotation.priorityQueue, ['w11_a.jpg']);
  result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal(result.status.current.name, 'w11_a.jpg');
  assert.deepEqual(result.status.rotation.priorityQueue, []);
  result = await f.manager.applyAction('next');
  assert.equal(result.ok, true);
  assert.equal(result.status.current.name, 'w10_ten_words.jpg', 'old rotation resumes after the image that was current before import');
  assert.equal(result.status.rotation.resumeAfter, null);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('import failure before publish leaves library, index, wallpaper and state unchanged', async () => {
  const f = await fixture();
  const sources = path.join(f.root, 'sources');
  await fs.mkdir(sources, { recursive: true });
  const input = path.join(sources, 'new.png');
  await fs.writeFile(input, 'new');
  f.backend.task = { exists: true, enabled: true, state: 'Ready', interval: 'PT30M', lastTaskResult: 0, managedRunner: false };
  f.backend.wallpaperPath = path.join(f.libraryDir, 'w01_one.jpg');
  await fs.writeFile(path.join(f.libraryDir, '.wallpaper_index'), '0');
  const before = await f.manager.listImages();
  f.backend.failManagedRunner = true;
  const result = await f.manager.applyAction('import', { paths: [input] });
  assert.equal(result.ok, false);
  assert.match(result.error, /simulated runner migration failure/);
  assert.deepEqual(await f.manager.listImages(), before);
  assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w01_one.jpg'));
  assert.equal(await f.manager.readIndex(), 0);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('analyze/import reject unsupported parameter shapes before touching files', async () => {
  const f = await fixture();
  let result = await f.manager.applyAction('analyze', { paths: 'not-an-array' });
  assert.equal(result.ok, false);
  assert.match(result.error, /paths/);
  result = await f.manager.applyAction('import', { rotation: 'sideways' });
  assert.equal(result.ok, false);
  assert.match(result.error, /rotation/);
  assert.equal(f.backend.calls.some(([name]) => name === 'ensureManagedRunner'), false);
  await fs.rm(f.root, { recursive: true, force: true });
});

test('recommendation actions pass full library paths to the engine and enforce the 20-photo minimum', async () => {
  const f = await fixture();
  const calls = [];
  f.manager.recommender = {
    async status(images) { calls.push(['status', images.length]); return { eligible: images.length >= 20, libraryCount: images.length }; },
    async build(images, options) { calls.push(['build', images, options.targetWidth, options.targetHeight]); return { ok: true, recommendation: { ready: true } }; },
    async refresh(images, options) { calls.push(['refresh', images, options.targetWidth, options.targetHeight]); return { ok: true, recommendation: { ready: true } }; },
  };
  let result = await f.manager.applyAction('recommend_status');
  assert.equal(result.ok, true);
  assert.equal(result.recommendation.libraryCount, 3);
  result = await f.manager.applyAction('recommend_build');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'error.recommend.needMore');
  assert.equal(calls.some(([name]) => name === 'build'), false);
  // Add enough files to exercise manager -> engine path and screen-size forwarding.
  for (let i = 4; i <= 20; i += 1) await fs.writeFile(path.join(f.libraryDir, `w${String(i).padStart(2, '0')}_x.jpg`), 'x');
  result = await f.manager.applyAction('recommend_build');
  assert.equal(result.ok, true);
  const buildCall = calls.find(([name]) => name === 'build');
  assert.equal(buildCall[1].length, 20);
  assert.ok(buildCall[1].every((file) => path.isAbsolute(file) && file.startsWith(f.libraryDir)));
  assert.equal(buildCall[2], 1707);
  assert.equal(buildCall[3], 1067);
  result = await f.manager.applyAction('recommend_refresh');
  assert.equal(result.ok, true);
  assert.equal(calls.at(-1)[0], 'refresh');
  assert.equal(calls.at(-1)[1].length, 20);
  await fs.rm(f.root, { recursive: true, force: true });
});
