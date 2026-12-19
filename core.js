/**
 * Wallpaper Studio core.
 *
 * This file owns the library/index rules and the single control surface used
 * by both the HTTP UI route and the agent tool. OS calls are isolated behind
 * the small backend interface implemented in windows.js.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { resolveImageInputs } from './images.js';

export const ACTIONS = [
  'status', 'refresh', 'next', 'previous', 'select', 'interval', 'pause', 'resume', 'analyze', 'import',
  'recommend_status', 'recommend_build', 'recommend_refresh', 'recommend_apply', 'recommend_undo',
];
// Keep this identical to the legacy rotate_wallpaper.ps1 rule so both the
// plugin and an existing Windows task count and sort the same files.
export const IMAGE_NAME_RE = /^w\d{2}_.*\.jpg$/i;
export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 1440;
export const DEFAULT_INTERVAL_MINUTES = 30;

export function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function isSafeTaskName(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(value);
}

/**
 * Parse a Windows Task Scheduler repetition duration such as PT30M or PT23H59M.
 * Returns whole minutes, or null when the value is not a usable duration.
 */
export function parseIsoDurationMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim());
  if (!match) return null;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  const total = days * 1440 + hours * 60 + minutes + seconds / 60;
  if (!Number.isFinite(total) || total <= 0) return null;
  return Math.max(1, Math.round(total));
}

export function normalizeInterval(value) {
  let minutes = value;
  if (typeof value === 'string' && value.trim() !== '') minutes = Number(value);
  if (typeof minutes !== 'number' || !Number.isInteger(minutes)) {
    return { ok: false, code: 'error.interval.invalid', error: '轮换间隔必须是整数分钟（1–1440）。' };
  }
  if (minutes < MIN_INTERVAL_MINUTES || minutes > MAX_INTERVAL_MINUTES) {
    return { ok: false, code: 'error.interval.invalid', error: '轮换间隔需在 1–1440 分钟之间。' };
  }
  return { ok: true, minutes };
}

export function stepIndex(currentIndex, stateIndex, count, step) {
  if (!Number.isInteger(count) || count <= 0) return null;
  let base = currentIndex;
  if (!Number.isInteger(base) || base < 0 || base >= count) base = stateIndex;
  if (!Number.isInteger(base) || base < 0 || base >= count) {
    return step >= 0 ? 0 : count - 1;
  }
  return ((base + step) % count + count) % count;
}

/** Fisher-Yates shuffle using the injected random source. */
export function shuffleList(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function nextWallpaperNumber(images) {
  let max = 0;
  for (const name of images) {
    const match = /^w(\d{2})_/.exec(name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

/** Build a short, Windows-safe ASCII slug for an admitted recommendation. */
function recommendationSlug(title) {
  const tokens = String(title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((word) => word && !['wallpapers', 'wallpaper', 'backgrounds', 'background', 'images', 'image', 'free', 'top', 'best', 'desktop'].includes(word));
  const words = [];
  for (const word of tokens) {
    if (!words.includes(word)) words.push(word);
  }
  const stem = words.slice(0, 5).join('_').replace(/^_+|_+$/g, '');
  return (stem || 'pick').slice(0, 44).replace(/_+$/g, '') || 'pick';
}

function samePath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
}

function emptyStatus(defaultIntervalMinutes) {
  return {
    ok: false,
    error: '尚未读取壁纸状态',
    images: [],
    current: { name: null, path: null, inLibrary: false, index: null },
    recent: [],
    rotation: {
      taskName: null,
      statusKnown: false,
      installed: null,
      enabled: false,
      paused: null,
      intervalMinutes: defaultIntervalMinutes,
      intervalSource: 'unknown',
      intervalKnown: false,
      lastTaskResult: null,
      nextRunTime: null,
      lastRunTime: null,
      action: null,
      managedRunner: null,
      priorityQueue: [],
      priorityCount: 0,
      lastBatch: [],
      lastBatchAt: null,
      error: null,
    },
  };
}

export class WallpaperManager {
  /**
   * @param {{wallpaperDir: string, dataDir: string, taskName?: string, defaultIntervalMinutes?: number, importDir?: string, imagePipeline?: object, random?: function}} options
   * @param {object} backend OS backend: readState/setWallpaper/setTaskEnabled/setTaskInterval/ensureTask
   */
  constructor(options, backend) {
    if (!options || typeof options.wallpaperDir !== 'string' || !options.wallpaperDir.trim()) {
      throw new Error('wallpaperDir is required');
    }
    const configured = Number(options.defaultIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES);
    this.defaultIntervalMinutes = Number.isInteger(configured) && configured >= MIN_INTERVAL_MINUTES && configured <= MAX_INTERVAL_MINUTES
      ? configured
      : DEFAULT_INTERVAL_MINUTES;
    this.taskName = options.taskName || 'WallpaperCuratorRotate';
    if (!isSafeTaskName(this.taskName)) throw new Error('taskName contains unsupported characters');
    this.libraryDir = path.resolve(options.wallpaperDir);
    this.dataDir = path.resolve(options.dataDir || path.join(this.libraryDir, '.wallpaper-studio'));
    this.stateFile = path.join(this.libraryDir, '.wallpaper_index');
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.rotationStateFile = path.join(this.dataDir, 'rotation-state.json');
    this.logFile = path.join(this.dataDir, 'logs', 'activity.log');
    this.backend = backend;
    this.imagePipeline = options.imagePipeline || null;
    this.recommender = options.recommender || null;
    this.preview = options.preview || null;
    if (this.preview) {
      this.preview.onExpire = () => this.expirePreviewIfDue();
      this.preview.onAdmitPrevious = (state) => this.admitPreviewCopyToLibrary(state);
    }
    this.importDir = path.resolve(options.importDir || path.join(this.dataDir, 'inbox'));
    this.random = typeof options.random === 'function' ? options.random : Math.random;
    this.now = typeof options.now === 'function' ? options.now : (() => new Date());
    this.queue = Promise.resolve();
  }

  /** Serialize state-changing operations inside this plugin instance. */
  exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async listImages() {
    let entries;
    try {
      entries = await fs.readdir(this.libraryDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    return entries
      .filter((entry) => entry.isFile() && IMAGE_NAME_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  async readIndex() {
    try {
      const raw = (await fs.readFile(this.stateFile, 'utf8')).trim();
      return /^\d+$/.test(raw) ? Number(raw) : null;
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async readSettings() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      const checked = normalizeInterval(parsed?.intervalMinutes);
      if (checked.ok) return { intervalMinutes: checked.minutes };
    } catch {
      /* missing or malformed settings fall back to config */
    }
    return { intervalMinutes: this.defaultIntervalMinutes };
  }

  async writeAtomic(target, content, encoding = 'utf8') {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, content, encoding);
    await fs.rename(tmp, target);
  }

  async writeSettings(intervalMinutes) {
    const settings = { version: 1, intervalMinutes };
    await this.writeAtomic(this.settingsFile, JSON.stringify(settings, null, 2) + '\n');
    return settings;
  }

  async readRotationState() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.rotationStateFile, 'utf8'));
      return {
        version: 2,
        pendingPriority: Array.isArray(parsed?.pendingPriority)
          ? parsed.pendingPriority.filter((name) => typeof name === 'string' && IMAGE_NAME_RE.test(name))
          : [],
        lastBatch: Array.isArray(parsed?.lastBatch)
          ? parsed.lastBatch.filter((name) => typeof name === 'string' && IMAGE_NAME_RE.test(name))
          : [],
        lastBatchAt: typeof parsed?.lastBatchAt === 'string' ? parsed.lastBatchAt : null,
        lastPlayed: typeof parsed?.lastPlayed === 'string' ? parsed.lastPlayed : null,
        lastPlayedAt: typeof parsed?.lastPlayedAt === 'string' ? parsed.lastPlayedAt : null,
        resumeAfter: typeof parsed?.resumeAfter === 'string' && IMAGE_NAME_RE.test(parsed.resumeAfter) ? parsed.resumeAfter : null,
      };
    } catch (error) {
      if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return { version: 2, pendingPriority: [], lastBatch: [], lastBatchAt: null, lastPlayed: null, lastPlayedAt: null, resumeAfter: null };
    }
  }

  async writeRotationState(state) {
    const normalized = {
      version: 2,
      pendingPriority: Array.isArray(state.pendingPriority) ? state.pendingPriority.filter((n) => typeof n === 'string' && IMAGE_NAME_RE.test(n)) : [],
      lastBatch: Array.isArray(state.lastBatch) ? state.lastBatch.filter((n) => typeof n === 'string' && IMAGE_NAME_RE.test(n)) : [],
      lastBatchAt: state.lastBatchAt || null,
      lastPlayed: state.lastPlayed || null,
      lastPlayedAt: state.lastPlayedAt || null,
      resumeAfter: typeof state.resumeAfter === 'string' && IMAGE_NAME_RE.test(state.resumeAfter) ? state.resumeAfter : null,
    };
    await this.writeAtomic(this.rotationStateFile, JSON.stringify(normalized, null, 2) + '\n');
    return normalized;
  }

  async log(message) {
    try {
      await fs.mkdir(path.dirname(this.logFile), { recursive: true });
      await fs.appendFile(this.logFile, `${new Date().toISOString()} ${String(message).slice(0, 500)}\n`, 'utf8');
    } catch {
      /* diagnostics are best effort and never break a wallpaper action */
    }
  }

  async recentLog(limit = 5) {
    try {
      const raw = await fs.readFile(this.logFile, 'utf8');
      return raw.split(/\r?\n/).filter(Boolean).slice(-limit).reverse();
    } catch {
      return [];
    }
  }

  taskView(rawTask) {
    if (!rawTask || rawTask.exists !== true) {
      return { exists: false, enabled: false, intervalMinutes: null, lastTaskResult: null, nextRunTime: null, lastRunTime: null };
    }
    const enabled = rawTask.enabled === true && rawTask.state !== 'Disabled';
    const hasResult = rawTask.lastTaskResult !== null && rawTask.lastTaskResult !== undefined && rawTask.lastTaskResult !== '';
    const resultNumber = hasResult ? Number(rawTask.lastTaskResult) : null;
    return {
      exists: true,
      enabled,
      state: rawTask.state || null,
      intervalMinutes: parseIsoDurationMinutes(rawTask.interval),
      lastTaskResult: resultNumber !== null && Number.isFinite(resultNumber) ? resultNumber : null,
      nextRunTime: rawTask.nextRunTime || null,
      lastRunTime: rawTask.lastRunTime || null,
      action: rawTask.arguments || rawTask.execute || null,
      managedRunner: rawTask.managedRunner === true,
    };
  }

  async status() {
    const images = await this.listImages();
    const [indexRaw, settings, platform, rotationState] = await Promise.all([
      this.readIndex().catch(() => null),
      this.readSettings(),
      this.backend.readState().then((value) => ({ ok: true, value }), (error) => ({ ok: false, error })),
      this.readRotationState().catch(() => ({ pendingPriority: [], lastBatch: [], lastBatchAt: null })),
    ]);
    const recent = await this.recentLog();
    const rawWallpaper = platform.ok ? platform.value?.wallpaperPath : null;
    const rawTask = platform.ok ? platform.value?.task : null;
    const task = this.taskView(rawTask);

    let currentIndex = null;
    let currentName = rawWallpaper ? path.basename(rawWallpaper) : null;
    if (rawWallpaper) {
      const located = images.findIndex((name) => samePath(path.join(this.libraryDir, name), rawWallpaper));
      if (located >= 0) {
        currentIndex = located;
        currentName = images[located];
      }
    }
    const validStateIndex = Number.isInteger(indexRaw) && indexRaw >= 0 && indexRaw < images.length ? indexRaw : null;
    const baseIndex = currentIndex !== null ? currentIndex : validStateIndex;
    const statusKnown = platform.ok;
    const installed = statusKnown ? task.exists : null;
    const enabled = statusKnown && task.exists && task.enabled;
    const taskInterval = task.exists ? task.intervalMinutes : null;
    const intervalMinutes = statusKnown && task.exists && taskInterval !== null
      ? taskInterval
      : settings.intervalMinutes;
    const intervalSource = !statusKnown
      ? 'unknown'
      : task.exists
        ? (taskInterval !== null ? 'task' : 'unknown')
        : 'settings';
    const platformError = platform.ok ? null : errorMessage(platform.error);
    const priorityQueue = rotationState.pendingPriority.filter((name) => images.includes(name));
    const lastBatch = rotationState.lastBatch.filter((name) => images.includes(name));

    return {
      ok: true,
      readAt: new Date().toISOString(),
      libraryDir: this.libraryDir,
      images,
      count: images.length,
      current: {
        name: currentName,
        path: rawWallpaper || null,
        inLibrary: currentIndex !== null,
        index: currentIndex,
      },
      index: baseIndex,
      stateIndex: validStateIndex,
      recent,
      rotation: {
        taskName: this.taskName,
        statusKnown,
        installed,
        enabled,
        paused: statusKnown ? !enabled : null,
        state: statusKnown ? (task.state || null) : null,
        intervalMinutes,
        intervalSource,
        intervalKnown: statusKnown && intervalSource !== 'unknown',
        lastTaskResult: statusKnown ? task.lastTaskResult : null,
        nextRunTime: enabled ? task.nextRunTime : null,
        lastRunTime: statusKnown ? task.lastRunTime : null,
        healthy: statusKnown && enabled && taskInterval !== null
          && (task.lastTaskResult === null || task.lastTaskResult === 0 || task.lastTaskResult === 267011),
        action: statusKnown ? (task.action || null) : null,
        managedRunner: statusKnown ? task.managedRunner === true : null,
        priorityQueue,
        priorityCount: priorityQueue.length,
        lastBatch,
        lastBatchAt: rotationState.lastBatchAt || null,
        resumeAfter: rotationState.resumeAfter || null,
        error: platformError,
      },
      platformError,
    };
  }

  async safeStatus() {
    try {
      return await this.status();
    } catch (error) {
      return { ...emptyStatus(this.defaultIntervalMinutes), error: errorMessage(error), rotation: { ...emptyStatus(this.defaultIntervalMinutes).rotation, taskName: this.taskName } };
    }
  }

  async performSet(images, targetIndex) {
    const name = images[targetIndex];
    const fullPath = path.join(this.libraryDir, name);
    await this.backend.setWallpaper(fullPath);
    await this.writeAtomic(this.stateFile, String(targetIndex), 'ascii');
    await this.log(`set ${targetIndex} ${name}`);
    return { name, index: targetIndex };
  }

  async analyzeImages(params) {
    if (!this.imagePipeline) throw new Error('图片处理管线未配置');
    const paths = params.paths === undefined ? undefined : params.paths;
    if (paths !== undefined && !Array.isArray(paths)) throw new Error('paths 必须是图片或文件夹路径的数组');
    const resolved = await resolveImageInputs(paths, { dataDir: this.dataDir, defaultDir: this.importDir });
    const screen = await this.backend.screenSize();
    const report = await this.imagePipeline.analyze(resolved.files, {
      targetWidth: screen.width,
      targetHeight: screen.height,
      dataDir: this.dataDir,
    });
    const okCount = report.items.filter((item) => item.ok).length;
    const candidateImages = report.items.filter((item) => item.ok && Array.isArray(item.watermarkCandidates) && item.watermarkCandidates.length > 0).length;
    await this.log(`analyze ${okCount}/${resolved.files.length} candidates=${candidateImages} screen=${screen.width}x${screen.height}`);
    return {
      ok: true,
      code: 'images.analyzed',
      message: `已检查 ${okCount} 张图片，其中 ${candidateImages} 张有可疑水印提示（需目视确认，不等于确认有水印）；未修改图库或当前壁纸。`,
      targetScreen: screen,
      sourceFiles: resolved.files,
      ignored: resolved.ignored,
      usedDefaultDir: resolved.usedDefaultDir,
      inboxDir: this.importDir,
      analysis: report.items,
    };
  }

  async withDesktopState(recommendation) {
    let desktop = null;
    let desktopError = null;
    if (this.preview) {
      try {
        desktop = await this.preview.status();
      } catch (error) {
        desktopError = errorMessage(error);
      }
    }
    return { ...recommendation, desktop, ...(desktopError ? { desktopError } : {}) };
  }

  async recommendationStatus() {
    if (!this.recommender) throw Object.assign(new Error('AI 推荐引擎未配置'), { code: 'error.recommend.unavailable' });
    if (this.preview) {
      try {
        if (await this.preview.isDue()) await this.expirePreviewIfDue();
      } catch (error) {
        await this.log(`recommendation status expiry check failed: ${errorMessage(error)}`);
      }
    }
    const images = await this.listImages();
    const recommendation = await this.recommender.status(images);
    return { ok: true, recommendation: await this.withDesktopState(recommendation) };
  }

  /**
   * Copy the active trial's processed image into the personal library under a
   * fresh wNN name. The caller persists state.admittedName so retries never
   * add the same recommendation twice.
   */
  async admitPreviewCopyToLibrary(state) {
    if (!state?.activePath || !state?.candidate?.id) {
      throw Object.assign(new Error('没有可加入轮播的推荐试用。'), { code: 'error.preview.none' });
    }
    if (state.admittedName) {
      const existing = path.join(this.libraryDir, state.admittedName);
      try {
        const stat = await fs.stat(existing);
        if (stat.isFile()) return { outputName: state.admittedName };
      } catch {
        /* try to restore the library copy from the trial copy below */
      }
    }
    let source;
    try {
      source = await fs.stat(state.activePath);
      if (!source.isFile() || source.size <= 0) throw new Error('trial copy is empty');
    } catch {
      throw Object.assign(new Error('推荐试用的图片副本不存在，无法加入图库。'), { code: 'error.preview.sourceMissing' });
    }
    const images = await this.listImages();
    const number = nextWallpaperNumber(images);
    if (number > 99) {
      throw Object.assign(new Error('个人图库已使用到 w99，已无法再按 wNN_名称.jpg 规则加入推荐；请先整理图库。'), { code: 'error.preview.libraryFull' });
    }
    const outputName = `w${String(number).padStart(2, '0')}_rec_${recommendationSlug(state.candidate.title)}.jpg`;
    const destination = path.join(this.libraryDir, outputName);
    if (images.some((name) => name.toLowerCase() === outputName.toLowerCase())) {
      throw Object.assign(new Error(`图库中已经存在同名文件：${outputName}`), { code: 'error.preview.libraryCollision' });
    }
    const tmp = path.join(this.libraryDir, `.admit-${state.token || process.pid}-${Date.now()}.tmp`);
    try {
      await fs.copyFile(state.activePath, tmp);
      await fs.rename(tmp, destination);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
    await this.log(`recommendation admitted to library output=${outputName} from=${state.candidate.id}`);
    return { outputName };
  }

  /**
   * Choose the next wallpaper after the trial's original interruption. The
   * admitted copy sits at the end of the normal rotation; resume from the
   * image that was current before the trial (or the persisted index when the
   * previous wallpaper was outside the library), without immediately
   * replaying the just-admitted picture when the old one was last.
   */
  async nextWallpaperForExpiredTrial(state, images, admittedName) {
    const admittedIndex = images.indexOf(admittedName);
    let base = -1;
    if (state.beforePath) {
      const beforeName = path.basename(state.beforePath).toLowerCase();
      base = images.findIndex((name) => name.toLowerCase() === beforeName);
    }
    if (base < 0) {
      const saved = await this.readIndex().catch(() => null);
      if (Number.isInteger(saved) && saved >= 0 && saved < images.length) base = saved;
    }
    let index = stepIndex(base, null, images.length, 1);
    if (index === admittedIndex && images.length > 1) index = stepIndex(index, null, images.length, 1);
    return { index, name: images[index] };
  }

  async switchAfterExpiredTrial(state, next) {
    let indexRaw = null;
    try {
      indexRaw = await fs.readFile(this.stateFile, 'ascii');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    try {
      await this.backend.setWallpaper(path.join(this.libraryDir, next.name));
      await this.writeAtomic(this.stateFile, String(next.index), 'ascii');
    } catch (error) {
      try {
        if (indexRaw !== null) await this.writeAtomic(this.stateFile, indexRaw, 'ascii');
        else await fs.unlink(this.stateFile).catch(() => {});
      } catch (restoreError) {
        await this.log(`trial rollback could not restore index: ${errorMessage(restoreError)}`);
      }
      await this.backend.setWallpaper(state.activePath).catch((restoreError) => this.log(`trial rollback could not restore wallpaper: ${errorMessage(restoreError)}`));
      throw error;
    }
  }

  /** Run a due trial exactly once under the manager's exclusive queue. */
  async expirePreviewIfDue() {
    if (!this.preview) return null;
    return this.exclusive(() => this.expirePreviewIfDueLocked());
  }

  async expirePreviewIfDueLocked() {
    if (!this.preview) return null;
    const state = await this.preview.readState();
    if (!state) return null;
    if (this.now().getTime() < this.preview.dueAtMs(state)) return null;
    const platform = await this.backend.readState();
    const current = platform?.wallpaperPath || null;
    if (!current || !samePath(current, state.activePath)) {
      const warning = await this.preview.releasePersisted(state, current);
      const outcome = {
        type: 'ended',
        token: state.token,
        candidate: state.candidate,
        reason: 'wallpaperChanged',
        finishedAt: this.now().toISOString(),
        warning,
      };
      await this.preview.writeOutcome(outcome).catch(() => {});
      await this.log(`expired trial ended without admission: wallpaper changed warning=${warning || 'none'}`);
      return outcome;
    }
    try {
      let admittedName = state.admittedName;
      if (!admittedName) {
        const added = await this.admitPreviewCopyToLibrary(state);
        admittedName = added.outputName;
        state.admittedName = admittedName;
        await this.preview.writeState(state);
      }
      const images = await this.listImages();
      if (!images.includes(admittedName)) {
        throw Object.assign(new Error(`加入轮播的文件未在图库中找到：${admittedName}`), { code: 'error.preview.admitMissing' });
      }
      const next = await this.nextWallpaperForExpiredTrial(state, images, admittedName);
      await this.switchAfterExpiredTrial(state, next);
      let warning = null;
      if (state.taskPausedByPreview) {
        try {
          await this.preview.resumeHeldRotation();
        } catch (error) {
          warning = errorMessage(error);
          await this.log(`expired trial switched wallpaper but rotation restore failed: ${warning}`);
        }
      }
      const outcome = {
        type: 'admitted',
        token: state.token,
        candidate: state.candidate,
        outputName: admittedName,
        nextName: next.name,
        admittedAt: this.now().toISOString(),
        taskRestored: Boolean(state.taskPausedByPreview && !warning),
        warning,
      };
      await this.preview.completeAdmission(state, outcome);
      await this.log(`expired trial admitted token=${state.token} output=${admittedName} next=${next.name} warning=${warning || 'none'}`);
      return outcome;
    } catch (error) {
      await this.preview.recordExpiryFailure(state, error);
      return { type: 'retry', token: state.token, error: errorMessage(error), admittedName: state.admittedName || null };
    }
  }

  /**
   * Apply one processed recommendation to the desktop as a reversible
   * trial, or undo it. Both use the same serialized control path as manual
   * library wallpaper changes. A due trial is finalized first so status and
   * UI never act on an expired preview.
   */
  async recommendationDesktopAction(action, params = {}) {
    let result;
    try {
      if (!this.preview) {
        throw Object.assign(new Error('桌面推荐预览未配置'), { code: 'error.preview.unavailable' });
      }
      result = await this.exclusive(async () => {
        const expired = await this.expirePreviewIfDueLocked();
        if (action === 'recommend_undo' && expired?.type === 'admitted') {
          return {
            ok: true,
            code: 'preview.expiredAdmitted',
            message: `试用期已满，已将「${expired.candidate?.title || '上一张推荐'}」加入壁纸轮播（${expired.outputName}）并切换到「${expired.nextName}」，不能再撤销本次试用。`,
            admission: expired,
          };
        }
        if (action === 'recommend_apply') {
          return this.preview.apply(params.id, { previousDecision: params.previousDecision });
        }
        return this.preview.undo();
      });
    } catch (error) {
      const message = errorMessage(error);
      await this.log(`ERROR action=${action} ${message}`);
      result = {
        ok: false,
        code: typeof error?.code === 'string' && error.code.startsWith('error.') ? error.code : 'error.operationFailed',
        error: message,
        ...(error?.pendingDecision ? { pendingDecision: error.pendingDecision } : {}),
      };
    }
    try {
      result.recommendation = (await this.recommendationStatus()).recommendation;
    } catch (error) {
      result.previewRefreshWarning = errorMessage(error);
    }
    return result;
  }

  /** End a desktop preview after a library wallpaper has replaced it. */
  async releasePreviewAfterChange(message) {
    if (!this.preview) return message;
    try {
      const released = await this.preview.releaseAfterLibraryChange();
      if (released?.warning) {
        await this.log(`preview rotation warning after wallpaper change: ${released.warning}`);
        return `${message} 注意：推荐预览已结束，但自动轮换未能恢复：${released.warning}`;
      }
    } catch (error) {
      const warning = errorMessage(error);
      await this.log(`preview release after wallpaper change failed: ${warning}`);
      return `${message} 注意：推荐预览状态未能清理：${warning}`;
    }
    return message;
  }

  async recommendationBuild() {
    if (!this.recommender) throw Object.assign(new Error('AI 推荐引擎未配置'), { code: 'error.recommend.unavailable' });
    const names = await this.listImages();
    if (names.length < 20) {
      throw Object.assign(new Error(`图库至少需要 20 张照片，当前 ${names.length} 张`), { code: 'error.recommend.needMore' });
    }
    const images = names.map((name) => path.join(this.libraryDir, name));
    const screen = await this.backend.screenSize();
    const result = await this.recommender.build(images, { targetWidth: screen.width, targetHeight: screen.height });
    return { ...result, recommendation: await this.withDesktopState(result.recommendation) };
  }

  async recommendationRefresh() {
    if (!this.recommender) throw Object.assign(new Error('AI 推荐引擎未配置'), { code: 'error.recommend.unavailable' });
    const images = (await this.listImages()).map((name) => path.join(this.libraryDir, name));
    const screen = await this.backend.screenSize();
    const result = await this.recommender.refresh(images, { targetWidth: screen.width, targetHeight: screen.height });
    return { ...result, recommendation: await this.withDesktopState(result.recommendation) };
  }

  normalizeWatermarkSpecs(raw, files) {
    if (raw === undefined || raw === null) return new Map();
    let entries;
    if (Array.isArray(raw)) {
      entries = raw;
    } else if (typeof raw === 'object') {
      entries = Object.entries(raw).map(([filePath, spec]) => ({ path: filePath, ...(spec || {}) }));
    } else {
      throw new Error('watermarks 必须是按图片指定模式的数组');
    }
    const specs = new Map();
    const findFile = (wanted) => {
      if (typeof wanted !== 'string' || !wanted.trim()) return null;
      const value = wanted.trim();
      const resolvedKey = path.resolve(value).toLowerCase();
      const direct = files.find((file) => path.resolve(file).toLowerCase() === resolvedKey);
      if (direct) return direct;
      const baseKey = path.basename(value).toLowerCase();
      const basenameMatches = files.filter((file) => path.basename(file).toLowerCase() === baseKey);
      return basenameMatches.length === 1 ? basenameMatches[0] : null;
    };
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('watermarks 的每一项必须是对象');
      const file = findFile(entry.path ?? entry.name ?? entry.sourcePath);
      if (!file) throw new Error(`watermarks 中指定的图片不在本次输入中或无法唯一匹配：${String(entry.path ?? entry.name ?? '')}`);
      if (specs.has(file)) throw new Error(`watermarks 重复指定了同一张图片：${path.basename(file)}`);
      const mode = String(entry.mode || 'auto').toLowerCase();
      if (!['auto', 'remove', 'none'].includes(mode)) throw new Error(`watermarks.mode 只能是 auto、remove 或 none：${mode}`);
      const spec = { mode };
      if (entry.regions !== undefined) {
        if (!Array.isArray(entry.regions)) throw new Error(`watermarks.regions 必须是 [x,y,w,h] 的数组：${path.basename(file)}`);
        const regions = [];
        for (const region of entry.regions) {
          if (!Array.isArray(region) || region.length !== 4 || region.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
            throw new Error(`watermark region 必须是四个数字 [x,y,w,h]：${path.basename(file)}`);
          }
          regions.push(region);
        }
        if (regions.length > 0) spec.regions = regions;
      }
      specs.set(file, spec);
    }
    return specs;
  }

  async importImages(params) {
    if (!this.imagePipeline) throw new Error('图片处理管线未配置');
    const paths = params.paths === undefined ? undefined : params.paths;
    if (paths !== undefined && !Array.isArray(paths)) throw new Error('paths 必须是图片或文件夹路径的数组');
    const rotation = String(params.rotation || 'auto').toLowerCase();
    if (!['auto', 'none', 'ccw', 'cw', '180'].includes(rotation)) throw new Error('rotation 只能是 auto、none、ccw、cw 或 180');
    const fit = String(params.fit || 'cover').toLowerCase();
    if (!['cover', 'contain_blur'].includes(fit)) throw new Error('fit 只能是 cover 或 contain_blur');
    const focus = String(params.focus || 'auto').toLowerCase();
    if (!['auto', 'center', 'top', 'bottom', 'left', 'right'].includes(focus)) throw new Error('focus 只能是 auto、center、top、bottom、left 或 right');
    const enhance = params.enhance !== false;

    const resolved = await resolveImageInputs(paths, { dataDir: this.dataDir, defaultDir: this.importDir });
    const watermarkSpecs = this.normalizeWatermarkSpecs(params.watermarks, resolved.files);
    const screen = await this.backend.screenSize();
    const existingImages = await this.listImages();
    const startNumber = nextWallpaperNumber(existingImages);
    if (startNumber > 99) throw new Error('图库已使用到 w99，无法继续按 wNN_名称.jpg 规则新增');
    const stageDir = path.join(this.dataDir, 'staging', `${Date.now()}-${process.pid}-${Math.floor(this.random() * 1e6)}`);
    await fs.mkdir(stageDir, { recursive: true });
    const items = resolved.files.map((file) => ({
      path: file,
      ...(watermarkSpecs.has(file) ? { watermarks: watermarkSpecs.get(file) } : {}),
    }));
    try {
      const report = await this.imagePipeline.process(items, {
        targetWidth: screen.width,
        targetHeight: screen.height,
        outputDir: stageDir,
        startNumber,
        rotation,
        fit,
        focus,
        enhance,
      });
      const succeeded = report.items.filter((item) => item.ok);
      const failed = report.items.filter((item) => !item.ok).map((item) => ({ sourcePath: item.sourcePath, error: item.error }));
      if (succeeded.length === 0) {
        await this.log(`import failed all ${failed.length}: ${failed.map((f) => f.error).join(' | ').slice(0, 300)}`);
        return {
          ok: false,
          code: 'error.import.noSuccess',
          error: `没有图片成功处理：${failed.map((f) => `${path.basename(f.sourcePath || '')}：${f.error}`).join('；')}`,
          failed,
          ignored: resolved.ignored,
          targetScreen: screen,
        };
      }

      const published = [];
      const oldIndex = await this.readIndex().catch(() => null);
      let hadOldState = true;
      try {
        await fs.access(this.rotationStateFile);
      } catch {
        hadOldState = false;
      }
      const oldState = await this.readRotationState();
      const before = await this.backend.readState().catch(() => null);
      const oldWallpaper = before?.wallpaperPath || null;
      try {
        // Migration happens before publishing anything. The runner understands
        // the existing .wallpaper_index even when the priority queue is empty.
        await this.backend.ensureManagedRunner();
        for (const item of succeeded) {
          const destination = path.join(this.libraryDir, item.outputName);
          try {
            await fs.access(destination);
            throw new Error(`目标壁纸文件已存在，拒绝覆盖：${item.outputName}`);
          } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
          }
        }
        for (const item of succeeded) {
          const destination = path.join(this.libraryDir, item.outputName);
          await fs.rename(item.outputPath, destination);
          published.push(destination);
        }
        const names = succeeded.map((item) => item.outputName);
        const batchOrder = names.length > 1 ? shuffleList(names, this.random) : [...names];
        const first = batchOrder[0];
        const remaining = batchOrder.slice(1);
        const oldCurrentName = oldWallpaper
          ? existingImages.find((name) => samePath(path.join(this.libraryDir, name), oldWallpaper)) || null
          : null;
        const queuedBefore = oldState.pendingPriority.filter((name) => existingImages.includes(name));
        const pendingPriority = remaining.concat(queuedBefore);
        let resumeAfter = oldState.resumeAfter && existingImages.includes(oldState.resumeAfter) ? oldState.resumeAfter : null;
        if (!resumeAfter && queuedBefore.length === 0) resumeAfter = oldCurrentName;
        const newImages = await this.listImages();
        const targetIndex = newImages.indexOf(first);
        if (targetIndex < 0) throw new Error('新壁纸写入后没有在图库中找到，无法设为当前壁纸');
        const picked = await this.performSet(newImages, targetIndex);
        await this.writeRotationState({
          version: 2,
          pendingPriority,
          lastBatch: batchOrder,
          lastBatchAt: this.now().toISOString(),
          lastPlayed: first,
          lastPlayedAt: this.now().toISOString(),
          resumeAfter,
        });
        const imported = succeeded.map((item) => ({ ...item, outputPath: path.join(this.libraryDir, item.outputName) }));
        await this.log(`import ok first=${picked.name} pending=${pendingPriority.join(',') || '-'} resumeAfter=${resumeAfter || '-'} count=${names.length} failed=${failed.length} screen=${screen.width}x${screen.height}`);
        return {
          ok: true,
          code: 'import.ok',
          message: await this.releasePreviewAfterChange(`已处理并加入 ${names.length} 张壁纸，当前随机优先播放 ${picked.name}；${pendingPriority.length ? `其余 ${pendingPriority.length} 张新图将在后续轮换中优先播放。` : '新图已加入轮播。'}`),
          imported,
          failed,
          ignored: resolved.ignored,
          priority: { current: picked.name, pending: pendingPriority, batch: batchOrder, resumeAfter },
          targetScreen: screen,
        };
      } catch (error) {
        // Roll back only files and state this call created/changed.
        for (const file of published) await fs.unlink(file).catch(() => {});
        if (Number.isInteger(oldIndex)) await this.writeAtomic(this.stateFile, String(oldIndex), 'ascii').catch(() => {});
        else await fs.unlink(this.stateFile).catch(() => {});
        if (hadOldState) await this.writeRotationState(oldState).catch(() => {});
        else await fs.unlink(this.rotationStateFile).catch(() => {});
        if (oldWallpaper) await this.backend.setWallpaper(oldWallpaper).catch((restoreError) => this.log(`rollback wallpaper failed: ${errorMessage(restoreError)}`));
        await this.log(`import rollback: ${errorMessage(error)}`);
        throw error;
      }
    } finally {
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Single control surface for the UI and the agent tool.
   * @param {string} action
   * @param {{name?: string, index?: number|string, minutes?: number|string}} [params]
   */
  async applyAction(action, params = {}) {
    try {
      if (!ACTIONS.includes(action)) {
        return { ok: false, code: 'error.unknownAction', error: `未知操作：${String(action)}`, status: await this.safeStatus() };
      }
      if (action === 'status' || action === 'refresh') {
        return { ok: true, code: 'status.refreshed', message: '已刷新壁纸状态。', status: await this.status() };
      }
      if (action === 'recommend_status') return await this.recommendationStatus();
      if (action === 'recommend_build') return await this.recommendationBuild();
      if (action === 'recommend_refresh') return await this.recommendationRefresh();
      if (action === 'recommend_apply' || action === 'recommend_undo') {
        return await this.recommendationDesktopAction(action, params);
      }
      const result = await this.exclusive(async () => {
        if (action === 'analyze') return this.analyzeImages(params);
        if (action === 'import') return this.importImages(params);
        if (action === 'interval') {
          const checked = normalizeInterval(params.minutes);
          if (!checked.ok) return { ok: false, code: checked.code, error: checked.error };
          const { minutes } = checked;
          const platform = await this.backend.readState();
          const taskExists = platform?.task?.exists === true;
          if (taskExists) await this.backend.setTaskInterval(minutes);
          await this.writeSettings(minutes);
          await this.log(`interval ${minutes}${taskExists ? ' (task updated)' : ' (saved; task not installed)'}`);
          return {
            ok: true,
            code: taskExists ? 'interval.updated' : 'interval.saved',
            message: taskExists ? `轮换间隔已改为每 ${minutes} 分钟。` : `已保存间隔为 ${minutes} 分钟；启用自动轮换后生效。`,
          };
        }
        if (action === 'pause') {
          const platform = await this.backend.readState();
          const task = this.taskView(platform?.task);
          if (!task.exists) return { ok: true, code: 'pause.notInstalled', message: '自动轮换尚未启用，无需暂停。' };
          if (!task.enabled) {
            if (this.preview) await this.preview.relinquishTaskHold().catch((error) => this.log(`preview hold release on pause failed: ${errorMessage(error)}`));
            return { ok: true, code: 'pause.already', message: '自动轮换已经处于暂停状态。' };
          }
          await this.backend.setTaskEnabled(false);
          if (this.preview) await this.preview.relinquishTaskHold().catch((error) => this.log(`preview hold release on pause failed: ${errorMessage(error)}`));
          await this.log('pause task');
          return { ok: true, code: 'pause.ok', message: '已暂停自动轮换；当前壁纸保持不变。' };
        }
        if (action === 'resume') {
          const platform = await this.backend.readState();
          const task = this.taskView(platform?.task);
          const activeTrial = this.preview ? await this.preview.status().catch(() => null) : null;
          if (activeTrial?.active && !(task.exists && task.enabled)) {
            return {
              ok: true,
              code: 'resume.trialActive',
              message: `推荐「${activeTrial.candidate?.title || '壁纸'}」正在 ${activeTrial.trialMinutes} 分钟试用中，到期后会自动加入壁纸轮播、切换到下一张并恢复自动轮换。如需提前结束，请回到「AI 精准推荐」窗口点「撤销应用」。`,
            };
          }
          if (task.exists && task.enabled) {
            return { ok: true, code: 'resume.already', message: '自动轮换已经在运行。' };
          }
          if (task.exists) {
            await this.backend.setTaskEnabled(true);
            await this.log('resume task');
            return { ok: true, code: 'resume.ok', message: '已继续自动轮换。' };
          }
          const settings = await this.readSettings();
          await this.backend.ensureTask(settings.intervalMinutes);
          await this.log(`install task interval=${settings.intervalMinutes}`);
          return { ok: true, code: 'resume.installed', message: `已启用自动轮换，每 ${settings.intervalMinutes} 分钟切换一张。` };
        }

        const images = await this.listImages();
        if (images.length === 0) return { ok: false, code: 'error.library.empty', error: `图库中没有符合 wNN_名称.jpg 规则的图片：${this.libraryDir}` };
        const platform = await this.backend.readState().catch(() => null);
        const rawWallpaper = platform?.wallpaperPath || null;
        const rawTask = this.taskView(platform?.task);
        let currentIndex = -1;
        if (rawWallpaper) currentIndex = images.findIndex((name) => samePath(path.join(this.libraryDir, name), rawWallpaper));
        const stateRaw = await this.readIndex().catch(() => null);
        const stateIndex = Number.isInteger(stateRaw) && stateRaw >= 0 && stateRaw < images.length ? stateRaw : null;
        const baseIndex = currentIndex >= 0 ? currentIndex : stateIndex;

        if (action === 'next' || action === 'previous') {
          let target = -1;
          let consumedPriority = null;
          let usedResume = false;
          if (action === 'next') {
            const rotationState = await this.readRotationState();
            const pending = rotationState.pendingPriority.filter((name) => images.includes(name));
            if (pending.length > 0) {
              target = images.indexOf(pending[0]);
              consumedPriority = pending[0];
            } else if (rotationState.resumeAfter && images.includes(rotationState.resumeAfter)) {
              target = stepIndex(images.indexOf(rotationState.resumeAfter), stateIndex, images.length, 1);
              usedResume = true;
            }
          }
          if (target < 0) target = stepIndex(baseIndex, stateIndex, images.length, action === 'next' ? 1 : -1);
          const picked = await this.performSet(images, target);
          if (consumedPriority || usedResume) {
            const rotationState = await this.readRotationState();
            if (consumedPriority) {
              rotationState.pendingPriority = rotationState.pendingPriority.filter((name) => images.includes(name) && name !== consumedPriority);
            }
            if (usedResume) rotationState.resumeAfter = null;
            rotationState.lastPlayed = picked.name;
            rotationState.lastPlayedAt = this.now().toISOString();
            await this.writeRotationState(rotationState);
          }
          return {
            ok: true,
            code: action === 'next' ? 'next.ok' : 'previous.ok',
            message: await this.releasePreviewAfterChange(`已${action === 'next' ? (consumedPriority ? '切换下一张新图' : '切换下一张') : '切换上一张'}：${picked.name}（${picked.index + 1}/${images.length}）。`),
            picked,
          };
        }
        if (action === 'select') {
          let target = -1;
          if (typeof params.name === 'string' && params.name.trim()) {
            target = images.indexOf(params.name.trim());
          } else if (typeof params.index === 'number' || (typeof params.index === 'string' && /^\d+$/.test(params.index.trim()))) {
            const numeric = Number(params.index);
            if (Number.isInteger(numeric) && numeric >= 0 && numeric < images.length) target = numeric;
          } else {
            return { ok: false, code: 'error.select.missing', error: '请指定图库中的文件名或 0 起始序号。' };
          }
          if (target < 0) return { ok: false, code: 'error.select.notFound', error: '没有在图库中找到指定的图片。' };
          const picked = await this.performSet(images, target);
          const rotationState = await this.readRotationState();
          if (rotationState.pendingPriority.includes(picked.name)) {
            rotationState.pendingPriority = rotationState.pendingPriority.filter((name) => images.includes(name) && name !== picked.name);
            rotationState.lastPlayed = picked.name;
            rotationState.lastPlayedAt = this.now().toISOString();
            await this.writeRotationState(rotationState);
          }
          await this.log(`selected from task=${rawTask.exists ? 'installed' : 'absent'} base=${String(baseIndex)}`);
          return { ok: true, code: 'select.ok', message: await this.releasePreviewAfterChange(`已设为壁纸：${picked.name}（${picked.index + 1}/${images.length}）。`), picked };
        }
        return { ok: false, code: 'error.unsupported', error: '未实现的操作。' };
      });
      return { ...result, status: await this.safeStatus() };
    } catch (error) {
      const message = errorMessage(error);
      await this.log(`ERROR action=${action} ${message}`);
      const code = typeof error?.code === 'string' && error.code.startsWith('error.') ? error.code : 'error.operationFailed';
      return { ok: false, code, error: message, ...(action.startsWith('recommend_') ? {} : { status: await this.safeStatus() }) };
    }
  }

  /** Filename-only image lookup for the HTTP image route. */
  async imagePath(name) {
    if (typeof name !== 'string' || !IMAGE_NAME_RE.test(name) || path.basename(name) !== name) return null;
    const images = await this.listImages();
    if (!images.includes(name)) return null;
    return path.join(this.libraryDir, name);
  }
}
