import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DesktopPreview } from '../preview.js';
import { WallpaperManager } from '../core.js';

class FakeBackend {
  constructor(wallpaperPath, taskEnabled = true) {
    this.wallpaperPath = wallpaperPath;
    this.task = {
      exists: true,
      enabled: taskEnabled,
      state: taskEnabled ? 'Ready' : 'Disabled',
      interval: 'PT30M',
      lastTaskResult: 0,
      managedRunner: true,
      arguments: '"wallpaper_studio_rotate.vbs"',
    };
    this.calls = [];
    this.failSet = false;
    this.failEnable = false;
  }

  async screenSize() {
    return { width: 1707, height: 1067 };
  }

  async readState() {
    return { wallpaperPath: this.wallpaperPath, task: { ...this.task } };
  }

  async setWallpaper(fullPath) {
    this.calls.push(['setWallpaper', fullPath]);
    if (this.failSet) throw new Error('simulated wallpaper failure');
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) throw new Error('wallpaper is not a file');
    this.wallpaperPath = fullPath;
  }

  async setTaskEnabled(enabled) {
    this.calls.push(['setTaskEnabled', enabled]);
    if (enabled && this.failEnable) throw new Error('simulated task enable failure');
    if (!this.task.exists) throw new Error('task missing');
    this.task.enabled = enabled;
    this.task.state = enabled ? 'Ready' : 'Disabled';
  }

  async ensureManagedRunner() {
    this.task.managedRunner = true;
  }
}

class FakeRecommender {
  constructor(root) {
    this.items = new Map();
    this.root = root;
  }

  async add(id, title, content) {
    const file = path.join(this.root, 'recommendations', 'pool', `w${id.slice(0, 2)}_${id}.jpg`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content ?? (`jpeg-${id}-` + 'x'.repeat(5000)));
    this.items.set(id, {
      file,
      candidate: { id, title, sourceDomain: `${id}.example`, scorePercent: 88 },
    });
    return file;
  }

  async poolItem(id) {
    return this.items.get(id) || null;
  }

  async status(images) {
    return {
      eligible: images.length >= 20,
      libraryCount: images.length,
      poolTarget: 50,
      poolCount: this.items.size,
      recommendedCount: 10,
      ready: true,
      recommended: [],
      desktop: null,
    };
  }
}

const ID_A = 'a'.repeat(20);
const ID_B = 'b'.repeat(20);
const START_MS = Date.parse('2026-12-19T06:00:00.000Z');

async function fixture({ taskEnabled = true, trialMinutes = 30 } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaper-preview-test-'));
  const libraryDir = path.join(root, 'library');
  const dataDir = path.join(root, 'data');
  await fs.mkdir(libraryDir, { recursive: true });
  const library = ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg'];
  for (const name of library) await fs.writeFile(path.join(libraryDir, name), `original ${name}`);
  await fs.writeFile(path.join(libraryDir, '.wallpaper_index'), '0');
  const original = path.join(libraryDir, 'w01_one.jpg');
  const backend = new FakeBackend(original, taskEnabled);
  const recommender = new FakeRecommender(root);
  const poolA = await recommender.add(ID_A, 'Anime landscape A');
  const poolB = await recommender.add(ID_B, 'Red architecture B');
  const logs = [];
  const clock = { now: START_MS };
  const timers = [];
  let nextTimerId = 1;
  const scheduler = {
    setTimeout(fn, delay) {
      const timer = { id: nextTimerId++, fn, delay, cleared: false, fired: false };
      nextTimerId += 1;
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (timer && typeof timer === 'object') timer.cleared = true;
    },
  };
  const preview = new DesktopPreview({
    dataDir,
    backend,
    recommender,
    trialMinutes,
    scheduler,
    now: () => new Date(clock.now),
    log: async (message) => { logs.push(message); },
  });
  const manager = new WallpaperManager({
    wallpaperDir: libraryDir,
    dataDir,
    recommender,
    preview,
    now: () => new Date(clock.now),
  }, backend);
  return {
    root, libraryDir, dataDir, original, backend, recommender, poolA, poolB,
    preview, manager, logs, clock, timers, scheduler,
  };
}

async function cleanup(f) {
  f.preview.clearTimer();
  await fs.rm(f.root, { recursive: true, force: true });
}

function advance(f, ms) {
  f.clock.now += ms;
}

async function previewCopies(f) {
  try {
    return (await fs.readdir(path.join(f.dataDir, 'desktop-preview'))).filter((name) => name.endsWith('.jpg'));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

async function libraryNames(f) {
  return (await f.manager.listImages());
}

function activeTimers(f) {
  return f.timers.filter((timer) => !timer.cleared && !timer.fired);
}

test('apply uses a stable copy, holds running rotation, and undo restores the original wallpaper and task', async () => {
  const f = await fixture();
  try {
    assert.equal(await f.preview.status(), null);
    const applied = await f.preview.apply(ID_A);
    assert.equal(applied.ok, true);
    assert.equal(applied.code, 'preview.applied');
    assert.equal(applied.desktop.active, true);
    assert.equal(applied.desktop.canUndo, true);
    assert.equal(applied.desktop.beforeName, 'w01_one.jpg');
    assert.equal(applied.desktop.taskPausedByPreview, true);
    assert.equal(applied.desktop.trialMinutes, 30);
    assert.equal(applied.desktop.expiresAt, new Date(START_MS + 30 * 60_000).toISOString());
    assert.equal(applied.desktop.remainingSeconds, 1800);
    assert.equal(activeTimers(f).length, 1);
    assert.equal(activeTimers(f)[0].delay, 1_800_000);
    assert.equal(f.backend.wallpaperPath.startsWith(path.join(f.dataDir, 'desktop-preview')), true);
    assert.equal(path.basename(f.backend.wallpaperPath).startsWith('active-'), true);
    assert.notEqual(f.backend.wallpaperPath, f.poolA);
    assert.equal(await fs.readFile(f.backend.wallpaperPath, 'utf8'), await fs.readFile(f.poolA, 'utf8'));
    assert.equal(f.backend.task.enabled, false);
    assert.equal(f.backend.task.state, 'Disabled');
    assert.equal(await fs.readFile(path.join(f.libraryDir, '.wallpaper_index'), 'utf8'), '0');
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
    const firstCopy = f.backend.wallpaperPath;

    const second = await f.preview.apply(ID_B, { previousDecision: 'discard' });
    assert.equal(second.desktop.active, true);
    assert.equal(second.desktop.beforeName, 'w01_one.jpg', 'comparing candidates keeps the initial undo target');
    assert.equal(second.admittedPreviousName, null);
    assert.notEqual(f.backend.wallpaperPath, firstCopy);
    assert.equal(await fs.readFile(f.backend.wallpaperPath, 'utf8'), await fs.readFile(f.poolB, 'utf8'));
    assert.equal((await previewCopies(f)).length, 1, 'previous trial copy is cleaned after the new one is active');
    assert.equal(f.backend.task.enabled, false);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);

    const undone = await f.preview.undo();
    assert.equal(undone.ok, true);
    assert.equal(undone.code, 'preview.undone');
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
    assert.equal(f.backend.task.state, 'Ready');
    assert.equal(await f.preview.status(), null);
    assert.equal(activeTimers(f).length, 0);
    assert.deepEqual(await previewCopies(f), []);
    assert.equal(await fs.readFile(f.poolA, 'utf8'), 'jpeg-' + ID_A + '-' + 'x'.repeat(5000));
    assert.equal(await fs.readFile(f.poolB, 'utf8'), 'jpeg-' + ID_B + '-' + 'x'.repeat(5000));
  } finally {
    await cleanup(f);
  }
});

test('a task that was already paused stays paused through apply and undo', async () => {
  const f = await fixture({ taskEnabled: false });
  try {
    const applied = await f.preview.apply(ID_A);
    assert.equal(applied.ok, true);
    assert.equal(applied.desktop.taskPausedByPreview, false);
    assert.equal(f.backend.task.enabled, false);
    assert.equal(f.backend.calls.some(([name]) => name === 'setTaskEnabled'), false);
    const undone = await f.preview.undo();
    assert.equal(undone.code, 'preview.undone');
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, false);
    assert.equal(f.backend.task.state, 'Disabled');
  } finally {
    await cleanup(f);
  }
});

test('stale preview never overwrites a newer wallpaper and releases the held rotation', async () => {
  const f = await fixture();
  try {
    await f.preview.apply(ID_A);
    const external = path.join(f.root, 'someone-else.jpg');
    await fs.writeFile(external, 'another wallpaper');
    f.backend.wallpaperPath = external;
    const status = await f.preview.status();
    assert.equal(status.active, false);
    assert.equal(status.stale, true);
    assert.equal(status.canUndo, false);
    await assert.rejects(() => f.preview.undo(), (error) => error.code === 'error.preview.stale');
    assert.equal(f.backend.wallpaperPath, external);
    assert.equal(f.backend.task.enabled, true);
    assert.equal(await f.preview.status(), null);
    assert.deepEqual(await previewCopies(f), []);
  } finally {
    await cleanup(f);
  }
});

test('a failed apply rolls back copy, state and held rotation; a failed undo keeps the trial undoable', async () => {
  const f = await fixture();
  try {
    f.backend.failSet = true;
    await assert.rejects(() => f.preview.apply(ID_A), /simulated wallpaper failure/);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
    assert.equal(await f.preview.status(), null);
    assert.deepEqual(await previewCopies(f), []);

    f.backend.failSet = false;
    await f.preview.apply(ID_A);
    const active = f.backend.wallpaperPath;
    f.backend.failSet = true;
    await assert.rejects(() => f.preview.undo(), /simulated wallpaper failure/);
    assert.equal(f.backend.wallpaperPath, active);
    assert.equal((await f.preview.status()).active, true);
    assert.equal(f.backend.task.enabled, false);

    f.backend.failSet = false;
    const undone = await f.preview.undo();
    assert.equal(undone.ok, true);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
  } finally {
    await cleanup(f);
  }
});

test('undo reports a rotation-restore failure after restoring the wallpaper and still clears the trial', async () => {
  const f = await fixture();
  try {
    await f.preview.apply(ID_A);
    f.backend.failEnable = true;
    const undone = await f.preview.undo();
    assert.equal(undone.ok, true);
    assert.equal(undone.code, 'preview.undoneWithWarning');
    assert.match(undone.warning, /simulated task enable failure/);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, false);
    assert.equal(await f.preview.status(), null);
    assert.deepEqual(await previewCopies(f), []);
  } finally {
    await cleanup(f);
  }
});

test('recommend_apply and recommend_undo integrate with the manager without changing library index or queue', async () => {
  const f = await fixture();
  try {
    const rotationState = {
      version: 2,
      pendingPriority: ['w03_three.jpg'],
      lastBatch: ['w03_three.jpg'],
      lastBatchAt: '2026-12-19T05:00:00.000Z',
      lastPlayed: 'w03_three.jpg',
      lastPlayedAt: '2026-12-19T05:00:00.000Z',
      resumeAfter: 'w01_one.jpg',
    };
    await fs.mkdir(f.dataDir, { recursive: true });
    await fs.writeFile(path.join(f.dataDir, 'rotation-state.json'), JSON.stringify(rotationState));
    const beforeQueue = await fs.readFile(path.join(f.dataDir, 'rotation-state.json'), 'utf8');

    const applied = await f.manager.applyAction('recommend_apply', { id: ID_A });
    assert.equal(applied.ok, true);
    assert.equal(applied.recommendation.desktop.active, true);
    assert.equal(applied.recommendation.desktop.candidate.id, ID_A);
    assert.equal(f.backend.task.enabled, false);
    assert.equal((await f.manager.status()).current.inLibrary, false);
    assert.equal(await f.manager.readIndex(), 0);
    assert.equal(await fs.readFile(path.join(f.dataDir, 'rotation-state.json'), 'utf8'), beforeQueue);

    const undone = await f.manager.applyAction('recommend_undo');
    assert.equal(undone.ok, true);
    assert.equal(undone.recommendation.desktop, null);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
    assert.equal(await f.manager.readIndex(), 0);
    assert.equal(await fs.readFile(path.join(f.dataDir, 'rotation-state.json'), 'utf8'), beforeQueue);
    const none = await f.manager.applyAction('recommend_undo');
    assert.equal(none.ok, false);
    assert.equal(none.code, 'error.preview.none');
    assert.ok(none.recommendation);
  } finally {
    await cleanup(f);
  }
});

test('choosing a library wallpaper ends the trial and releases its rotation hold without admitting it', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    assert.equal(f.backend.task.enabled, false);
    const next = await f.manager.applyAction('next');
    assert.equal(next.ok, true);
    assert.equal(next.status.current.name, 'w02_two.jpg');
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
    assert.equal(f.backend.task.enabled, true);
    assert.equal(await f.preview.status(), null);
    assert.equal(activeTimers(f).length, 0);
    assert.deepEqual(await previewCopies(f), []);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
    const undo = await f.manager.applyAction('recommend_undo');
    assert.equal(undo.ok, false);
    assert.equal(undo.code, 'error.preview.none');
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
  } finally {
    await cleanup(f);
  }
});

test('explicit pause during a trial owns the pause; resume is deferred while the trial is active', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    const pause = await f.manager.applyAction('pause');
    assert.equal(pause.code, 'pause.already');
    assert.equal((await f.preview.status()).taskPausedByPreview, false);
    const blocked = await f.manager.applyAction('resume');
    assert.equal(blocked.ok, true);
    assert.equal(blocked.code, 'resume.trialActive');
    assert.equal(f.backend.task.enabled, false);
    const undone = await f.manager.applyAction('recommend_undo');
    assert.equal(undone.ok, true);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, false, 'explicit user pause is not reversed by undo');

    f.backend.task.enabled = true;
    f.backend.task.state = 'Ready';
    await f.manager.applyAction('recommend_apply', { id: ID_B });
    const resume = await f.manager.applyAction('resume');
    assert.equal(resume.ok, true);
    assert.equal(resume.code, 'resume.trialActive');
    assert.equal(f.backend.task.enabled, false, 'resume cannot cut a 30-minute trial short');
    assert.equal((await f.preview.status()).taskPausedByPreview, true);
    const undone2 = await f.manager.applyAction('recommend_undo');
    assert.equal(undone2.ok, true);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
  } finally {
    await cleanup(f);
  }
});

test('30-minute expiry admits the trial as a new wNN library JPEG, switches to the next image and resumes rotation', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    assert.equal(await f.manager.expirePreviewIfDue(), null, 'not due at apply time');
    advance(f, 30 * 60_000 + 1);
    const outcome = await f.manager.expirePreviewIfDue();
    assert.equal(outcome.type, 'admitted');
    assert.equal(outcome.outputName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal(outcome.nextName, 'w02_two.jpg');
    assert.equal(outcome.taskRestored, true);
    assert.equal(outcome.warning, null);
    const admittedPath = path.join(f.libraryDir, outcome.outputName);
    assert.equal(await fs.readFile(admittedPath, 'utf8'), 'jpeg-' + ID_A + '-' + 'x'.repeat(5000));
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg', outcome.outputName]);
    assert.equal(await fs.readFile(path.join(f.libraryDir, 'w01_one.jpg'), 'utf8'), 'original w01_one.jpg');
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
    assert.equal(await f.manager.readIndex(), 1);
    assert.equal(f.backend.task.enabled, true);
    assert.equal((await f.manager.status()).current.name, 'w02_two.jpg');
    const status = await f.preview.status();
    assert.equal(status.active, false);
    assert.equal(status.lastOutcome.type, 'admitted');
    assert.equal(status.lastOutcome.outputName, outcome.outputName);
    assert.deepEqual(await previewCopies(f), []);
    assert.equal(await fs.readFile(f.poolA, 'utf8'), 'jpeg-' + ID_A + '-' + 'x'.repeat(5000));
    assert.equal(await f.manager.expirePreviewIfDue(), null, 'expiry is idempotent');
    assert.equal((await libraryNames(f)).length, 4, 'no duplicate admission on a repeated expiry call');
  } finally {
    await cleanup(f);
  }
});

test('expiry switches once but keeps an originally paused rotation paused', async () => {
  const f = await fixture({ taskEnabled: false });
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    advance(f, 30 * 60_000);
    const outcome = await f.manager.expirePreviewIfDue();
    assert.equal(outcome.type, 'admitted');
    assert.equal(outcome.taskRestored, false);
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
    assert.equal(f.backend.task.enabled, false);
    assert.equal((await libraryNames(f)).length, 4);
  } finally {
    await cleanup(f);
  }
});

test('expiry failure keeps the admitted copy and active trial, then retries without duplicating it', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    advance(f, 30 * 60_000 + 1);
    f.backend.failSet = true;
    const retry = await f.manager.expirePreviewIfDue();
    assert.equal(retry.type, 'retry');
    assert.equal(retry.admittedName, 'w04_rec_anime_landscape_a.jpg');
    assert.match(retry.error, /simulated wallpaper failure/);
    assert.equal((await libraryNames(f)).filter((name) => name.includes('_rec_')).length, 1);
    const waiting = await f.preview.status();
    assert.equal(waiting.active, true);
    assert.equal(waiting.overdue, true);
    assert.equal(waiting.admittedName, 'w04_rec_anime_landscape_a.jpg');
    assert.match(waiting.expiryError, /simulated wallpaper failure/);
    assert.equal(f.backend.task.enabled, false);
    assert.equal(activeTimers(f).length, 1);

    f.backend.failSet = false;
    assert.equal(await f.manager.expirePreviewIfDue(), null, 'retry waits for nextAttemptAt');
    advance(f, 15_000);
    const admitted = await f.manager.expirePreviewIfDue();
    assert.equal(admitted.type, 'admitted');
    assert.equal(admitted.outputName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal(admitted.nextName, 'w02_two.jpg');
    assert.equal((await libraryNames(f)).filter((name) => name.includes('_rec_')).length, 1);
    assert.equal((await libraryNames(f)).length, 4);
    assert.equal(f.backend.task.enabled, true);
    assert.equal((await f.preview.status()).lastOutcome.type, 'admitted');
  } finally {
    await cleanup(f);
  }
});

test('expiry after an external wallpaper change ends the trial without admitting or overwriting', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    const external = path.join(f.root, 'someone-else.jpg');
    await fs.writeFile(external, 'another wallpaper');
    f.backend.wallpaperPath = external;
    advance(f, 30 * 60_000 + 1);
    const outcome = await f.manager.expirePreviewIfDue();
    assert.equal(outcome.type, 'ended');
    assert.equal(outcome.reason, 'wallpaperChanged');
    assert.equal(f.backend.wallpaperPath, external);
    assert.equal(f.backend.task.enabled, true);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
    assert.equal((await f.preview.status()).lastOutcome.type, 'ended');
    assert.deepEqual(await previewCopies(f), []);
  } finally {
    await cleanup(f);
  }
});

test('applying another recommendation while trialing requires an explicit admit/discard decision and changes nothing until then', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    const beforeWallpaper = f.backend.wallpaperPath;
    const required = await f.manager.applyAction('recommend_apply', { id: ID_B });
    assert.equal(required.ok, false);
    assert.equal(required.code, 'error.preview.decisionRequired');
    assert.equal(required.pendingDecision.current.id, ID_A);
    assert.equal(required.pendingDecision.next.id, ID_B);
    assert.equal(required.recommendation.desktop.candidate.id, ID_A);
    assert.equal(f.backend.wallpaperPath, beforeWallpaper);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
    assert.equal(f.backend.task.enabled, false);

    const discarded = await f.manager.applyAction('recommend_apply', { id: ID_B, previousDecision: 'discard' });
    assert.equal(discarded.ok, true);
    assert.equal(discarded.recommendation.desktop.candidate.id, ID_B);
    assert.equal(discarded.recommendation.desktop.beforeName, 'w01_one.jpg');
    assert.equal(discarded.admittedPreviousName, null);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
    assert.equal((await previewCopies(f)).length, 1);
    assert.equal((await f.preview.status()).admittedName, null);
    const undone = await f.manager.applyAction('recommend_undo');
    assert.equal(undone.ok, true);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg']);
  } finally {
    await cleanup(f);
  }
});

test('choosing admit on a consecutive apply adds the previous trial to rotation and keeps it after undoing the new trial', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    advance(f, 60_000);
    const admitted = await f.manager.applyAction('recommend_apply', { id: ID_B, previousDecision: 'admit' });
    assert.equal(admitted.ok, true);
    assert.equal(admitted.admittedPreviousName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal(admitted.recommendation.desktop.candidate.id, ID_B);
    assert.equal(admitted.recommendation.desktop.beforeName, 'w01_one.jpg');
    assert.equal(admitted.recommendation.desktop.expiresAt, new Date(START_MS + 60_000 + 30 * 60_000).toISOString());
    assert.equal(await fs.readFile(path.join(f.libraryDir, admitted.admittedPreviousName), 'utf8'), 'jpeg-' + ID_A + '-' + 'x'.repeat(5000));
    assert.equal(await fs.readFile(f.backend.wallpaperPath, 'utf8'), 'jpeg-' + ID_B + '-' + 'x'.repeat(5000));
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg', 'w04_rec_anime_landscape_a.jpg']);
    assert.equal((await previewCopies(f)).length, 1, 'only the new trial copy remains in preview storage');
    assert.equal(f.backend.task.enabled, false);

    const undone = await f.manager.applyAction('recommend_undo');
    assert.equal(undone.ok, true);
    assert.equal(f.backend.wallpaperPath, f.original);
    assert.equal(f.backend.task.enabled, true);
    assert.deepEqual(await libraryNames(f), ['w01_one.jpg', 'w02_two.jpg', 'w03_three.jpg', 'w04_rec_anime_landscape_a.jpg'], 'the explicitly admitted previous picture stays in rotation');
    assert.equal(await f.manager.readIndex(), 0);
    assert.equal((await f.manager.status()).images.length, 4);
  } finally {
    await cleanup(f);
  }
});

test('if the new apply fails after admitting the previous picture, it is not added twice and retry needs no second decision', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    f.backend.failSet = true;
    const failed = await f.manager.applyAction('recommend_apply', { id: ID_B, previousDecision: 'admit' });
    assert.equal(failed.ok, false);
    assert.match(failed.error, /simulated wallpaper failure/);
    const activeState = await f.preview.status();
    assert.equal(activeState.active, true);
    assert.equal(activeState.candidate.id, ID_A);
    assert.equal(activeState.admittedName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal((await libraryNames(f)).filter((name) => name.includes('_rec_')).length, 1);
    assert.equal(await fs.readFile(f.backend.wallpaperPath, 'utf8'), 'jpeg-' + ID_A + '-' + 'x'.repeat(5000));

    f.backend.failSet = false;
    const retried = await f.manager.applyAction('recommend_apply', { id: ID_B });
    assert.equal(retried.ok, true);
    assert.equal(retried.admittedPreviousName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal(retried.recommendation.desktop.candidate.id, ID_B);
    assert.equal((await libraryNames(f)).filter((name) => name.includes('_rec_')).length, 1);
    assert.equal((await previewCopies(f)).length, 1);
  } finally {
    await cleanup(f);
  }
});

test('expiry boundary wins over undo and reports the admission', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    advance(f, 30 * 60_000);
    const lateUndo = await f.manager.applyAction('recommend_undo');
    assert.equal(lateUndo.ok, true);
    assert.equal(lateUndo.code, 'preview.expiredAdmitted');
    assert.equal(lateUndo.admission.outputName, 'w04_rec_anime_landscape_a.jpg');
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
    assert.equal((await libraryNames(f)).length, 4);
    assert.equal(lateUndo.recommendation.desktop.lastOutcome.type, 'admitted');
  } finally {
    await cleanup(f);
  }
});

test('a v0.5 trial without expiresAt is adopted using its original appliedAt and scheduled for the remaining time', async () => {
  const f = await fixture();
  try {
    await f.preview.apply(ID_A);
    const raw = JSON.parse(await fs.readFile(path.join(f.dataDir, 'desktop-preview', 'state.json'), 'utf8'));
    const legacy = {
      version: 1,
      token: raw.token,
      candidate: raw.candidate,
      activePath: raw.activePath,
      beforePath: raw.beforePath,
      beforeName: raw.beforeName,
      appliedAt: '2026-12-19T06:00:00.000Z',
      taskPausedByPreview: true,
    };
    f.preview.clearTimer();
    await fs.writeFile(path.join(f.dataDir, 'desktop-preview', 'state.json'), JSON.stringify(legacy));
    f.clock.now = START_MS + 10 * 60_000;
    await f.preview.start();
    const normalized = JSON.parse(await fs.readFile(path.join(f.dataDir, 'desktop-preview', 'state.json'), 'utf8'));
    assert.equal(normalized.version, 2);
    assert.equal(normalized.startedAt, '2026-12-19T06:00:00.000Z');
    assert.equal(normalized.expiresAt, '2026-12-19T06:30:00.000Z');
    assert.equal(activeTimers(f).length, 1);
    assert.equal(activeTimers(f)[0].delay, 20 * 60_000);
    const status = await f.preview.status();
    assert.equal(status.active, true);
    assert.equal(status.remainingSeconds, 1200);
    assert.equal(status.beforeName, 'w01_one.jpg');
  } finally {
    await cleanup(f);
  }
});

test('scheduled expiry callback runs the manager admission at the deadline', async () => {
  const f = await fixture();
  try {
    await f.manager.applyAction('recommend_apply', { id: ID_A });
    const timer = activeTimers(f)[0];
    assert.equal(timer.delay, 1_800_000);
    advance(f, 1_800_000);
    timer.fired = true;
    const pending = timer.fn();
    assert.equal(typeof pending?.then, 'function');
    await pending;
    assert.equal(f.backend.wallpaperPath, path.join(f.libraryDir, 'w02_two.jpg'));
    assert.equal((await libraryNames(f)).length, 4);
    assert.equal(f.backend.task.enabled, true);
    assert.equal((await f.preview.status()).lastOutcome.type, 'admitted');
  } finally {
    await cleanup(f);
  }
});
