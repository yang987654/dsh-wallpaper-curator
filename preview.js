/**
 * Temporary desktop trial for recommended wallpapers.
 *
 * A trial copies one processed recommendation into its own directory, so a
 * later pool rebuild can never remove the picture Windows is displaying.
 * A running rotation is held during the trial. If the user does not undo it,
 * the host promotes the trial into the rotation library after the trial
 * period (30 minutes by default), switches to the next wallpaper and resumes
 * the held rotation. State and the deadline are persisted, so the host can
 * reconcile an overdue trial after a reload or restart.
 *
 * This module only manages trial state, timers, stable copies and wallpaper /
 * task hold restoration. Adding the admitted copy to the library is delegated
 * to the host through onAdmitPrevious; adding it at expiry is delegated through
 * onExpire. Only wallpaper stop/start and the registry path are touched here.
 */

import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const STATE_VERSION = 2;
const ACTIVE_PREFIX = 'active-';
const ACTIVE_SUFFIX = '.jpg';
const RETRY_DELAY_MS = 15_000;

export const DEFAULT_TRIAL_MINUTES = 30;

function previewError(code, message, details) {
  return Object.assign(new Error(message), { code }, details || {});
}

function samePath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
}

function taskIsEnabled(task) {
  return Boolean(task && task.exists === true && task.enabled === true && task.state !== 'Disabled');
}

function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export class DesktopPreview {
  constructor(options = {}) {
    if (!options.dataDir || !options.backend || !options.recommender) {
      throw new Error('desktop preview requires dataDir, backend and recommender');
    }
    this.backend = options.backend;
    this.recommender = options.recommender;
    this.dataDir = path.resolve(options.dataDir);
    this.root = path.join(this.dataDir, 'desktop-preview');
    this.stateFile = path.join(this.root, 'state.json');
    this.outcomeFile = path.join(this.root, 'outcome.json');
    this.now = typeof options.now === 'function' ? options.now : (() => new Date());
    this.log = typeof options.log === 'function' ? options.log : async () => {};
    this.randomBytes = typeof options.randomBytes === 'function' ? options.randomBytes : randomBytes;
    const minutes = Number(options.trialMinutes);
    this.trialMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_TRIAL_MINUTES;
    this.trialMs = Math.max(1, Math.round(this.trialMinutes * 60_000));
    this.retryDelayMs = Number(options.retryDelayMs) > 0 ? Number(options.retryDelayMs) : RETRY_DELAY_MS;
    this.scheduler = options.scheduler || {
      setTimeout: (fn, delay) => setTimeout(fn, delay),
      clearTimeout: (id) => clearTimeout(id),
    };
    this.onExpire = typeof options.onExpire === 'function' ? options.onExpire : null;
    this.onAdmitPrevious = typeof options.onAdmitPrevious === 'function' ? options.onAdmitPrevious : null;
    this.timer = null;
  }

  normalizeState(parsed) {
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== 1 && parsed.version !== STATE_VERSION) return null;
    if (typeof parsed.activePath !== 'string' || typeof parsed.beforePath !== 'string' || !parsed.candidate?.id) return null;
    if (path.dirname(path.resolve(parsed.activePath)).toLowerCase() !== this.root.toLowerCase()) return null;
    const activeName = path.basename(parsed.activePath);
    if (!activeName.startsWith(ACTIVE_PREFIX) || !activeName.endsWith(ACTIVE_SUFFIX)) return null;
    const startedAt = validDate(parsed.startedAt) ? parsed.startedAt : parsed.appliedAt;
    if (!validDate(startedAt)) return null;
    let expiresAt = validDate(parsed.expiresAt) ? parsed.expiresAt : null;
    // v0.5 stored only appliedAt (and held rotation until undo). Adopt such an
    // in-progress trial as a 30-minute trial starting from that original time.
    if (!expiresAt) expiresAt = new Date(Date.parse(startedAt) + this.trialMs).toISOString();
    return {
      ...parsed,
      version: STATE_VERSION,
      appliedAt: validDate(parsed.appliedAt) ? parsed.appliedAt : startedAt,
      startedAt,
      expiresAt,
      taskPausedByPreview: Boolean(parsed.taskPausedByPreview),
      admittedName: typeof parsed.admittedName === 'string' && parsed.admittedName ? parsed.admittedName : null,
      nextAttemptAt: validDate(parsed.nextAttemptAt) ? parsed.nextAttemptAt : null,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  }

  async readState() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.stateFile, 'utf8'));
      return this.normalizeState(parsed);
    } catch {
      return null;
    }
  }

  async writeState(state) {
    await fs.mkdir(this.root, { recursive: true });
    const tmp = `${this.stateFile}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ ...state, version: STATE_VERSION }, null, 2) + '\n', 'utf8');
    await fs.rename(tmp, this.stateFile);
  }

  async clearState() {
    await fs.unlink(this.stateFile).catch((error) => {
      if (error?.code !== 'ENOENT') throw error;
    });
  }

  async readOutcome() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.outcomeFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || typeof parsed.token !== 'string' || typeof parsed.type !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async writeOutcome(outcome) {
    await fs.mkdir(this.root, { recursive: true });
    const tmp = `${this.outcomeFile}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(outcome, null, 2) + '\n', 'utf8');
    await fs.rename(tmp, this.outcomeFile);
  }

  async clearOutcome() {
    await fs.unlink(this.outcomeFile).catch((error) => {
      if (error?.code !== 'ENOENT') throw error;
    });
  }

  activePathForToken(token) {
    return path.join(this.root, `${ACTIVE_PREFIX}${token}${ACTIVE_SUFFIX}`);
  }

  /** Remove preview copies, keeping the explicitly supplied current file. */
  async removeCopies(keepPath = null) {
    let names;
    try {
      names = await fs.readdir(this.root);
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    for (const name of names) {
      if (!name.startsWith(ACTIVE_PREFIX) || !name.endsWith(ACTIVE_SUFFIX)) continue;
      const full = path.join(this.root, name);
      if (keepPath && samePath(full, keepPath)) continue;
      await fs.rm(full, { force: true }).catch(() => {});
    }
  }

  async fileExists(file) {
    if (typeof file !== 'string' || !file) return false;
    try {
      const stat = await fs.stat(file);
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  }

  clearTimer() {
    if (this.timer !== null) {
      this.scheduler.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Schedule the host expiry callback at an absolute epoch millisecond. */
  scheduleAt(epochMs) {
    this.clearTimer();
    if (!this.onExpire || !Number.isFinite(epochMs)) return undefined;
    const delay = Math.max(0, epochMs - this.now().getTime());
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      try {
        const pending = this.onExpire();
        if (pending && typeof pending.catch === 'function') {
          pending.catch((error) => this.log(`preview scheduled expiry failed: ${error instanceof Error ? error.message : String(error)}`));
        }
        return pending;
      } catch (error) {
        void this.log(`preview scheduled expiry failed: ${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    }, delay);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
    return this.timer;
  }

  dueAtMs(state) {
    const expiry = Date.parse(state.expiresAt);
    const retry = state.nextAttemptAt ? Date.parse(state.nextAttemptAt) : 0;
    return Math.max(expiry, Number.isFinite(retry) ? retry : 0);
  }

  scheduleForState(state) {
    if (!state) {
      this.clearTimer();
      return;
    }
    this.scheduleAt(this.dueAtMs(state));
  }

  /** Restore scheduling after plugin reload/start; persists a migrated state. */
  async start() {
    const state = await this.readState();
    if (!state) {
      this.clearTimer();
      return;
    }
    await this.writeState(state);
    this.scheduleForState(state);
  }

  async isDue() {
    const state = await this.readState();
    if (!state) return false;
    return this.now().getTime() >= this.dueAtMs(state);
  }

  /** Persist a failed expiry attempt and schedule a bounded retry. */
  async recordExpiryFailure(state, error, retryDelayMs = this.retryDelayMs) {
    const next = {
      ...state,
      lastError: String(error instanceof Error ? error.message : error).slice(0, 500),
      nextAttemptAt: new Date(this.now().getTime() + retryDelayMs).toISOString(),
    };
    await this.writeState(next);
    this.scheduleForState(next);
    await this.log(`preview expiry deferred for retry: ${next.lastError}`);
    return next;
  }

  /** Keep the durable outcome for the UI after the active trial is gone. */
  async completeAdmission(state, outcome) {
    try {
      await this.writeOutcome(outcome);
    } catch (error) {
      await this.log(`preview outcome write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.clearTimer();
    await this.clearState().catch(() => {});
    await this.removeCopies(null);
    await this.log(`preview trial finished token=${state.token} type=${outcome.type} output=${outcome.outputName || '-'} next=${outcome.nextName || '-'}`);
  }

  /** Pause a currently running rotation; already stopped/absent tasks are left alone. */
  async pauseRunningRotation() {
    const platform = await this.backend.readState();
    if (!taskIsEnabled(platform?.task)) return false;
    await this.backend.setTaskEnabled(false);
    const check = await this.backend.readState();
    if (taskIsEnabled(check?.task)) throw new Error('自动轮换没有暂停成功，为避免壁纸被定时替换，本次未应用推荐。');
    return true;
  }

  /** Resume a task only when the preview was the reason it stopped. */
  async resumeHeldRotation() {
    const platform = await this.backend.readState();
    const task = platform?.task;
    if (!task?.exists || taskIsEnabled(task)) return { restored: false, absent: !task?.exists };
    await this.backend.setTaskEnabled(true);
    const check = await this.backend.readState();
    if (!taskIsEnabled(check?.task)) throw new Error('自动轮换没有重新启用。');
    return { restored: true, absent: false };
  }

  async restoreRotationAfterFailure(held) {
    if (!held) return;
    try {
      await this.resumeHeldRotation();
    } catch (error) {
      await this.log(`preview rollback could not resume rotation: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async restorePreviousStateFile(previousState) {
    try {
      if (previousState) await this.writeState(previousState);
      else await this.clearState();
    } catch (error) {
      await this.log(`preview rollback could not restore state: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Report the persisted preview together with whether it still owns the
   * current desktop. Returns null when neither a trial nor an outcome exists.
   */
  async status() {
    const [state, outcome] = await Promise.all([this.readState(), this.readOutcome()]);
    if (!state) {
      return outcome ? { active: false, stale: false, canUndo: false, lastOutcome: outcome } : null;
    }
    const currentPath = (await this.backend.readState())?.wallpaperPath || null;
    const activeFileExists = await this.fileExists(state.activePath);
    const beforeAvailable = await this.fileExists(state.beforePath);
    const active = Boolean(currentPath && samePath(currentPath, state.activePath) && activeFileExists);
    const nowMs = this.now().getTime();
    return {
      active,
      stale: !active,
      canUndo: active && beforeAvailable,
      beforeAvailable,
      token: state.token || null,
      candidate: state.candidate,
      beforeName: path.basename(state.beforePath),
      appliedAt: state.appliedAt || null,
      startedAt: state.startedAt || state.appliedAt || null,
      expiresAt: state.expiresAt || null,
      trialMinutes: this.trialMinutes,
      remainingSeconds: Math.max(0, Math.ceil((Date.parse(state.expiresAt) - nowMs) / 1000)),
      overdue: nowMs >= Date.parse(state.expiresAt),
      expiryError: state.lastError || null,
      admittedName: state.admittedName || null,
      taskPausedByPreview: Boolean(state.taskPausedByPreview),
      lastOutcome: null,
    };
  }

  async releasePersisted(state, currentPath) {
    this.clearTimer();
    let warning = null;
    if (state.taskPausedByPreview) {
      try {
        await this.resumeHeldRotation();
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error);
        await this.log(`preview ended but rotation restore failed: ${warning}`);
      }
    }
    await this.clearState().catch(() => {});
    await this.clearOutcome().catch(() => {});
    // Never remove a preview copy Windows might still be displaying.
    await this.removeCopies(currentPath && samePath(currentPath, state.activePath) ? state.activePath : null);
    return warning;
  }

  /**
   * Copy a processed candidate to stable trial storage, hold a running
   * rotation, and make it the desktop wallpaper for the trial period.
   * Applying another candidate while a trial is still current either asks for
   * a previousDecision or, if the previous one was already admitted, proceeds.
   */
  async apply(id, options = {}) {
    const item = await this.recommender.poolItem(id);
    if (!item) {
      throw previewError('error.preview.notFound', '这条推荐已不在候选池中，无法应用；请刷新推荐后重试。');
    }
    let platform = await this.backend.readState();
    const previousCurrent = platform?.wallpaperPath || null;
    if (!previousCurrent) {
      throw previewError('error.preview.noWallpaper', '无法读取当前桌面壁纸，因此不能保证可以撤销；本次未应用推荐。');
    }
    let previousState = await this.readState();
    const continuing = Boolean(
      previousState
      && samePath(previousCurrent, previousState.activePath)
      && await this.fileExists(previousState.activePath),
    );
    if (previousState && !continuing) {
      // The previous trial is no longer on screen (for example it was changed
      // outside the plugin). Finish that session before starting a fresh one.
      await this.releasePersisted(previousState, previousCurrent);
      previousState = null;
    }
    let admittedPreviousName = null;
    if (continuing && previousState.candidate?.id === id) {
      return {
        ok: true,
        code: 'preview.already',
        message: `「${previousState.candidate.title || id}」正在桌面试用中，无需重复应用。`,
        desktop: await this.status(),
        admittedPreviousName: previousState.admittedName || null,
      };
    }
    if (continuing && !previousState.admittedName) {
      const decision = options.previousDecision;
      if (decision !== 'admit' && decision !== 'discard') {
        throw previewError(
          'error.preview.decisionRequired',
          `「${previousState.candidate.title || '上一张推荐'}」的试用尚未结束。应用「${item.candidate.title}」前，请先选择是否把上一张加入壁纸轮播。`,
          {
            pendingDecision: {
              current: previousState.candidate,
              next: item.candidate,
              expiresAt: previousState.expiresAt,
            },
          },
        );
      }
      if (decision === 'admit') {
        if (typeof this.onAdmitPrevious !== 'function') throw new Error('当前环境无法把推荐加入个人图库。');
        const admitted = await this.onAdmitPrevious(previousState, item.candidate);
        if (!admitted?.outputName) throw new Error('没有确认上一张推荐加入轮播的文件名。');
        previousState = { ...previousState, admittedName: admitted.outputName };
        await this.writeState(previousState);
        admittedPreviousName = admitted.outputName;
      }
    } else if (continuing && previousState.admittedName) {
      admittedPreviousName = previousState.admittedName;
    }

    const keepState = continuing ? previousState : null;
    const beforePath = keepState ? keepState.beforePath : previousCurrent;
    const token = this.randomBytes(8).toString('hex');
    const target = this.activePathForToken(token);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    let held = false;
    let stateWritten = false;
    let copied = false;

    try {
      await fs.mkdir(this.root, { recursive: true });
      await fs.copyFile(item.file, tmp);
      if (!(await this.fileExists(tmp))) throw new Error('推荐图片副本没有成功写入。');
      await fs.rename(tmp, target);
      copied = true;

      if (!keepState?.taskPausedByPreview) {
        held = await this.pauseRunningRotation();
      }
      const startedAt = this.now().toISOString();
      const expiresAt = new Date(Date.parse(startedAt) + this.trialMs).toISOString();
      const state = {
        version: STATE_VERSION,
        token,
        candidate: item.candidate,
        activePath: target,
        beforePath,
        beforeName: path.basename(beforePath),
        appliedAt: startedAt,
        startedAt,
        expiresAt,
        taskPausedByPreview: Boolean(keepState?.taskPausedByPreview || held),
        admittedName: null,
      };
      try {
        await this.writeState(state);
        stateWritten = true;
        await this.backend.setWallpaper(target);
      } catch (error) {
        if (stateWritten) await this.restorePreviousStateFile(keepState);
        const actual = await this.backend.readState().catch(() => null);
        if (actual?.wallpaperPath && samePath(actual.wallpaperPath, target) && !samePath(actual.wallpaperPath, previousCurrent)) {
          await this.backend.setWallpaper(previousCurrent).catch((restoreError) => this.log(`preview apply rollback could not restore wallpaper: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`));
        }
        if (actual?.wallpaperPath && !samePath(actual.wallpaperPath, target)) {
          await fs.rm(target, { force: true }).catch(() => {});
        }
        if (held) await this.restoreRotationAfterFailure(true);
        throw error;
      }

      if (keepState?.activePath && !samePath(keepState.activePath, target)) {
        await fs.rm(keepState.activePath, { force: true }).catch(() => {});
      }
      await this.removeCopies(target);
      await this.clearOutcome().catch(() => {});
      this.clearTimer();
      this.scheduleForState(state);
      await this.log(`preview applied id=${id} token=${token} before=${path.basename(beforePath)} held=${state.taskPausedByPreview} expires=${expiresAt}`);
      const admittedNote = admittedPreviousName ? `已先把之前的推荐「${previousState?.candidate?.title || '上一张'}」加入壁纸轮播（${admittedPreviousName}）。` : '';
      return {
        ok: true,
        code: 'preview.applied',
        message: `${admittedNote}已把「${item.candidate.title}」应用到桌面，开始 ${this.trialMinutes} 分钟试用${state.taskPausedByPreview ? '并暂缓自动轮换' : ''}；试用期满会自动加入壁纸轮播并切换到下一张，也可提前撤销恢复原壁纸「${path.basename(beforePath)}」。`,
        desktop: await this.status(),
        admittedPreviousName,
      };
    } catch (error) {
      if (!stateWritten) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        if (copied) await fs.rm(target, { force: true }).catch(() => {});
        if (held) await this.restoreRotationAfterFailure(true);
        if (!error?.code) {
          const message = error instanceof Error ? error.message : String(error);
          await this.log(`preview apply failed id=${id}: ${message}`);
        }
      }
      throw error;
    }
  }

  /**
   * Undo the trial. If the wallpaper changed by another route, refuse to
   * overwrite it, release any rotation hold, and report the stale session.
   */
  async undo() {
    const state = await this.readState();
    if (!state) {
      throw previewError('error.preview.none', '当前没有可撤销的推荐试用。');
    }
    const platform = await this.backend.readState();
    const currentPath = platform?.wallpaperPath || null;
    if (!currentPath || !samePath(currentPath, state.activePath)) {
      const warning = await this.releasePersisted(state, currentPath);
      const message = `桌面壁纸已由其他方式更改，未覆盖当前壁纸；已结束推荐试用${warning ? `（自动轮换恢复失败：${warning}）` : ''}。`;
      await this.log('preview stale at undo; current wallpaper left untouched');
      throw previewError('error.preview.stale', message);
    }
    if (!(await this.fileExists(state.beforePath))) {
      throw previewError('error.preview.beforeMissing', `应用前的壁纸文件已不存在（${state.beforePath}），当前试用未撤销。`);
    }

    await this.backend.setWallpaper(state.beforePath);
    let warning = null;
    if (state.taskPausedByPreview) {
      try {
        await this.resumeHeldRotation();
      } catch (error) {
        warning = error instanceof Error ? error.message : String(error);
        await this.log(`preview undo restored wallpaper but rotation restore failed: ${warning}`);
      }
    }
    this.clearTimer();
    await this.clearState().catch((error) => this.log(`preview undo state cleanup failed: ${error instanceof Error ? error.message : String(error)}`));
    await this.clearOutcome().catch(() => {});
    await this.removeCopies(null);
    await this.log(`preview undone restored=${path.basename(state.beforePath)} warning=${warning || 'none'}`);
    return {
      ok: true,
      code: warning ? 'preview.undoneWithWarning' : 'preview.undone',
      message: warning
        ? `已恢复应用前的壁纸「${path.basename(state.beforePath)}」，但自动轮换未能恢复：${warning}`
        : `已撤销推荐试用，恢复应用前的壁纸「${path.basename(state.beforePath)}」${state.taskPausedByPreview ? '，自动轮换已恢复' : ''}。`,
      warning,
      taskRestored: Boolean(state.taskPausedByPreview && !warning),
      desktop: null,
    };
  }

  /**
   * Called after a successful library wallpaper switch (next/previous/select/
   * import). The trial is no longer on screen, so end it and release any
   * rotation hold without admitting the picture.
   */
  async releaseAfterLibraryChange() {
    const state = await this.readState();
    if (!state) return { released: false, warning: null };
    const warning = await this.releasePersisted(state, null);
    await this.log('preview trial ended by library wallpaper change');
    return { released: true, warning };
  }

  /**
   * The user explicitly paused rotation in the main manager. From now on that
   * pause belongs to the user, so expiry / undo must not re-enable the task.
   */
  async relinquishTaskHold() {
    const state = await this.readState();
    if (!state?.taskPausedByPreview) return;
    state.taskPausedByPreview = false;
    await this.writeState(state);
    await this.log('preview rotation hold relinquished to explicit user pause');
  }
}
