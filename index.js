/**
 * Wallpaper Studio — Host half.
 *
 * One WallpaperManager serves both the browser UI's same-origin API and the
 * `wallpaper_studio` agent tool. The tool can analyze/import user-supplied
 * pictures through the local Python pipeline, then controls the same Windows
 * scheduled task and priority queue. Original inputs are never overwritten.
 */

import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import { ACTIONS, WallpaperManager, errorMessage } from './core.js';
import { ImagePipeline } from './images.js';
import { RecommendationEngine } from './recommend.js';
import { DesktopPreview } from './preview.js';
import { WindowsBackend } from './windows.js';

export const name = 'wallpaper-curator';
export const inject = ['tools', 'webServer'];

export const PREFIX = '/wallpaper-curator';
const MAX_JSON_BODY = 128 * 1024;
const MAX_UPLOAD_BYTES = 120 * 1024 * 1024;
const UPLOAD_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff']);

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_JSON_BODY) {
        rejected = true;
        reject(Object.assign(new Error('request body too large'), { code: 'TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const parsed = text ? JSON.parse(text) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('body must be a JSON object');
        resolve(parsed);
      } catch (error) {
        reject(Object.assign(new Error(errorMessage(error)), { code: 'BAD_JSON' }));
      }
    });
    req.on('error', (error) => {
      if (!rejected) reject(error);
    });
  });
}

function sameOriginPost(req) {
  const origin = req.headers?.origin;
  if (!origin || typeof origin !== 'string') return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function actionParams(body) {
  const params = {};
  if (typeof body.id === 'string') params.id = body.id;
  if (typeof body.previousDecision === 'string') params.previousDecision = body.previousDecision;
  if (typeof body.name === 'string') params.name = body.name;
  if (typeof body.index === 'number' || typeof body.index === 'string') params.index = body.index;
  if (typeof body.minutes === 'number' || typeof body.minutes === 'string') params.minutes = body.minutes;
  if (Array.isArray(body.paths)) params.paths = body.paths;
  if (Array.isArray(body.watermarks)) params.watermarks = body.watermarks;
  for (const key of ['rotation', 'fit', 'focus']) {
    if (typeof body[key] === 'string') params[key] = body[key];
  }
  if (typeof body.enhance === 'boolean') params.enhance = body.enhance;
  return params;
}

function safeUploadName(input) {
  let name = path.basename(String(input || 'photo.jpg'));
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').replace(/^[. ]+/g, '');
  if (!name) name = 'photo.jpg';
  if (name.length > 120) {
    const ext = path.extname(name).slice(0, 10);
    name = name.slice(0, Math.max(1, 120 - ext.length)) + ext;
  }
  return name;
}

function safeBatchId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : null;
}

function uploadRoot(manager) {
  return path.join(manager.dataDir, 'uploads');
}

async function receiveUpload(req, batchId, originalName, manager) {
  const batch = safeBatchId(batchId);
  if (!batch) throw Object.assign(new Error('无效的上传批次'), { status: 400 });
  const name = safeUploadName(originalName);
  const ext = path.extname(name).toLowerCase();
  if (!UPLOAD_EXTENSIONS.has(ext)) {
    throw Object.assign(new Error('仅支持 JPG、PNG、WebP、BMP、TIFF 图片'), { status: 400 });
  }
  const declared = Number(req.headers?.['content-length']);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('单张照片不能超过 120 MiB'), { status: 413 });
  }
  const root = uploadRoot(manager);
  const batchDir = path.join(root, batch);
  await fs.mkdir(batchDir, { recursive: true });
  const existing = await fs.readdir(batchDir);
  if (existing.filter((n) => !n.startsWith('.') && !n.endsWith('.part')).length >= 20) {
    throw Object.assign(new Error('单次最多上传 20 张照片'), { status: 400 });
  }
  const stem = path.basename(name, ext);
  let candidate = name;
  for (let suffix = 2; ; suffix += 1) {
    try {
      await fs.access(path.join(batchDir, candidate));
      candidate = `${stem}_${suffix}${ext}`;
    } catch (error) {
      if (error?.code === 'ENOENT') break;
      throw error;
    }
  }
  const finalPath = path.join(batchDir, candidate);
  const tmpPath = path.join(batchDir, `.upload-${randomUUID()}.part`);
  let bytes = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > MAX_UPLOAD_BYTES) {
        callback(Object.assign(new Error('单张照片不能超过 120 MiB'), { code: 'TOO_LARGE' }));
      } else {
        callback(null, chunk);
      }
    },
  });
  try {
    await pipeline(req, limiter, createWriteStream(tmpPath, { flags: 'wx' }));
    if (bytes === 0) throw Object.assign(new Error('上传内容为空'), { status: 400 });
    await fs.rename(tmpPath, finalPath);
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    if (error?.code === 'TOO_LARGE') error.status = 413;
    throw error;
  }
  return { ok: true, path: finalPath, name: candidate, originalName: String(originalName || name), size: bytes, batch };
}

async function sendImageFile(res, fullPath, contentType) {
  let stat;
  try {
    stat = await fs.stat(fullPath);
  } catch {
    return sendJson(res, 404, { ok: false, error: 'image not found' });
  }
  if (!stat.isFile()) return sendJson(res, 404, { ok: false, error: 'image not found' });
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const stream = createReadStream(fullPath);
  stream.on('error', () => {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'image read failed' });
    else res.destroy();
  });
  stream.pipe(res);
}

function makeHandler(manager) {
  return async (req, res) => {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const requestUrl = new URL(req.url || '/', 'http://localhost');
      const rawPath = requestUrl.pathname;
      const rest = rawPath.startsWith(PREFIX) ? rawPath.slice(PREFIX.length) : '';

      if (method === 'GET' && (rest === '/api/status' || rest === '/api/status/')) {
        return sendJson(res, 200, { ok: true, status: await manager.status() });
      }
      if (method === 'GET' && (rest === '/api/health' || rest === '/api/health/')) {
        return sendJson(res, 200, { ok: true, plugin: name, version: '0.6.0' });
      }
      if (method === 'GET' && (rest === '/api/recommend/status' || rest === '/api/recommend/status/')) {
        return sendJson(res, 200, await manager.recommendationStatus());
      }
      if (method === 'GET' && (rest === '/api/recommend/image' || rest === '/api/recommend/image/')) {
        const id = requestUrl.searchParams.get('id') || '';
        const fullPath = manager.recommender ? await manager.recommender.poolFilePath(id) : null;
        if (!fullPath) return sendJson(res, 404, { ok: false, error: 'recommended image not found' });
        return sendImageFile(res, fullPath, 'image/jpeg');
      }
      if (method === 'GET' && rest.startsWith('/api/image/')) {
        let imageName;
        try {
          imageName = decodeURIComponent(rest.slice('/api/image/'.length));
        } catch {
          return sendJson(res, 400, { ok: false, error: 'invalid image name' });
        }
        if (!imageName || imageName.includes('/') || imageName.includes('\\')) {
          return sendJson(res, 400, { ok: false, error: 'invalid image name' });
        }
        const fullPath = await manager.imagePath(imageName);
        if (!fullPath) return sendJson(res, 404, { ok: false, error: 'image not found' });
        let stat;
        try {
          stat = await fs.stat(fullPath);
        } catch {
          return sendJson(res, 404, { ok: false, error: 'image not found' });
        }
        if (!stat.isFile()) return sendJson(res, 404, { ok: false, error: 'image not found' });
        res.statusCode = 200;
        res.setHeader('Content-Type', imageName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (method === 'HEAD') {
          res.end();
          return;
        }
        return sendImageFile(res, fullPath, imageName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
      }
      if (method === 'GET' && (rest === '/api/analysis-preview' || rest === '/api/analysis-preview/')) {
        const previewRoot = path.resolve(manager.dataDir, 'previews', 'analysis');
        const requested = requestUrl.searchParams.get('path') || '';
        const fullPath = path.resolve(requested);
        if (!fullPath.startsWith(previewRoot + path.sep) || path.extname(fullPath).toLowerCase() !== '.jpg') {
          return sendJson(res, 403, { ok: false, error: 'preview path is outside the analysis folder' });
        }
        return sendImageFile(res, fullPath, 'image/jpeg');
      }
      if (method === 'POST' && (rest === '/api/upload' || rest === '/api/upload/')) {
        if (!sameOriginPost(req)) return sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' });
        try {
          const uploaded = await receiveUpload(
            req,
            requestUrl.searchParams.get('batch'),
            requestUrl.searchParams.get('name'),
            manager,
          );
          return sendJson(res, 200, uploaded);
        } catch (error) {
          return sendJson(res, Number(error?.status) || 400, { ok: false, error: errorMessage(error) });
        }
      }
      if (method === 'POST' && (rest === '/api/upload/cleanup' || rest === '/api/upload/cleanup/')) {
        if (!sameOriginPost(req)) return sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' });
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendJson(res, 400, { ok: false, error: errorMessage(error) });
        }
        const batch = safeBatchId(body.batch);
        if (!batch) return sendJson(res, 400, { ok: false, error: 'invalid upload batch' });
        const root = path.resolve(uploadRoot(manager));
        const target = path.resolve(root, batch);
        if (!target.startsWith(root + path.sep)) return sendJson(res, 400, { ok: false, error: 'invalid upload batch' });
        await fs.rm(target, { recursive: true, force: true });
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'POST' && (rest === '/api/action' || rest === '/api/action/')) {
        if (!sameOriginPost(req)) return sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' });
        let body;
        try {
          body = await readJsonBody(req);
        } catch (error) {
          return sendJson(res, error?.code === 'TOO_LARGE' ? 413 : 400, { ok: false, error: error?.code || errorMessage(error) });
        }
        if (typeof body.action !== 'string' || !ACTIONS.includes(body.action)) {
          return sendJson(res, 400, { ok: false, error: 'unknown action' });
        }
        return sendJson(res, 200, await manager.applyAction(body.action, actionParams(body)));
      }
      return sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (error) {
      try {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: errorMessage(error) });
        else res.destroy();
      } catch {
        /* connection already closed */
      }
    }
  };
}

const toolDefinition = {
      name: 'wallpaper_curator',
  host: 'independent',
  description:
    'Inspect and control the Windows desktop wallpaper rotation on this computer. '
    + 'Use status to list the available wNN_name.jpg pictures, the current wallpaper, the next/last scheduled run, and the interval. '
    + 'next and previous change the displayed picture immediately and advance the shared rotation index; select sets one picture by name or 0-based index; '
    + 'interval changes the Windows scheduled task repetition in whole minutes (1-1440); pause disables the task and resume enables it (or installs the bundled per-user task if absent). '
    + 'For pictures the user gives you: first call action=analyze with their file/folder paths (or omit paths to scan the configured inbox). It returns oriented-source dimensions, suggested rotation, low-corner watermark hints [x,y,w,h], and a numbered annotated previewPath. Heuristic hints can be false positives or misses, so inspect the source/annotated preview with image viewing when possible; never treat auto hints as proof. Then call action=import with the same paths. To remove a visually confirmed watermark first, pass watermarks: [{path,mode:"remove",regions:[[x,y,w,h]]}] in EXIF-oriented source coordinates before wallpaper rotation; mode=auto or none skips removal (hints are not blindly inpainted). Removal uses local mask inpainting with minimal changed area. Import then rotates portrait art 90 degrees CCW when rotation=auto (override rotation cw/ccw/none/180 after inspection), crops/fits to the current primary-screen logical resolution (fit cover by default; contain_blur keeps the whole picture), applies conservative local denoise/contrast/sharpening, writes NEW wNN_name.jpg copies without overwriting originals, migrates the scheduled task to the priority-aware bundled runner, and immediately displays one new picture chosen at random when there are several. Remaining new pictures play first in shuffled order; after the new batch, old rotation resumes after the picture that was current before import. Restoration is classical local processing, not generative reconstruction. Files stay local, at most 20 pictures per call. '
    + ' Recommendation actions require at least 20 library photos: recommend_status reads progress and the current 10 recommendations; recommend_build analyzes library visual/style commonality (with the configured model when available) and searches public Bing Images for similar wallpapers, downloads and rotates/fits/enhances candidates into a persistent processed pool of exactly 50, then serves the top 10. recommend_refresh rotates to the next 10 from that 50-item pool (replenishing to 50 if files were lost). Public web images remain the property of their authors; sources are shown and the feature is for personal wallpaper selection, not commercial redistribution. '
    + ' The user can preview recommendation pictures at a larger size, start a 30-minute desktop trial of one recommendation, and undo that trial. recommend_apply with id makes a stable processed copy the current desktop wallpaper; if automatic rotation was running it is temporarily paused so the trial is not switched away. The personal library, its priority queue and the rotation index are not modified at apply time. If a trial is not undone, when its 30 minutes have elapsed the host automatically adds the just-trialed picture to the personal rotation library as a new wNN_rec_*.jpg, switches to the next wallpaper, and resumes rotation if the trial held it. recommend_apply on a different id while another trial is still active returns code error.preview.decisionRequired unless previousDecision is supplied: first ask the user whether the previous trial wallpaper should be added to rotation, then pass previousDecision="admit" or "discard". recommend_undo restores the wallpaper that was current before the trial began, removes trial state and resumes rotation only if this trial paused it; it does not remove a copy the user already chose to admit. If the stored original is missing, or another route already changed the wallpaper, undo reports that instead of overwriting the newer choice. At the exact expiry boundary expiry wins over undo. Do not call these actions unless the user explicitly asks to apply, admit, discard or undo a recommendation on the desktop.',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ACTIONS,
        description: 'Operation: status/refresh read state; next/previous step the slideshow; select sets a named picture or index; interval requires minutes; pause/resume toggle rotation; analyze/import process user photos; recommend_status/recommend_build/recommend_refresh manage online AI recommendations; recommend_apply starts a reversible 30-minute desktop trial of one recommended id (and can admit/discard the previous trial when switching); recommend_undo restores the wallpaper from before that trial.',
      },
      id: {
        type: 'string',
        description: 'For action=recommend_apply: recommendation id from the recommended list of wallpaper_curator action=recommend_status (a 16–64 character lowercase hexadecimal id).',
      },
      previousDecision: {
        type: 'string',
        enum: ['admit', 'discard'],
        description: 'Only for action=recommend_apply when switching while another trial is active. Ask the user first: admit adds the previous trial picture to the personal rotation library before applying the new id; discard drops the previous trial picture. Omit if no trial is active.',
      },
      name: {
        type: 'string',
        description: 'Exact image filename from the status images list, for action=select (for example w08_wall.jpg).',
      },
      index: {
        type: 'integer',
        description: '0-based position in the sorted images list, for action=select when name is not given.',
      },
      minutes: {
        type: 'integer',
        description: 'New rotation interval in whole minutes, 1 through 1440, for action=interval. Values above 60 are allowed but rarely useful.',
      },
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: 'For action=analyze or import: image files and/or folders supplied by the user. Supported local extensions: jpg, jpeg, png, webp, bmp, tif, tiff. Omit to scan the configured inbox folder. At most 20 pictures per call.',
      },
      watermarks: {
        type: 'array',
        description: 'For action=import: optional visually confirmed watermark instructions matched by full path or unique basename. mode=remove REQUIRES regions and removes exactly those boxes; mode=auto (default) and none do not inpaint because heuristic hints are not proof. Regions use [x,y,w,h] in the EXIF-oriented source before wallpaper rotation.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            path: { type: 'string', description: 'Full path or unique filename from the analyze report.' },
            mode: { type: 'string', enum: ['auto', 'remove', 'none'], description: 'Watermark policy for this picture.' },
            regions: {
              type: 'array',
              description: 'Explicit visual-confirmed watermark rectangles [x,y,w,h].',
              items: { type: 'array', items: { type: 'number' } },
            },
          },
          required: ['path'],
        },
      },
      rotation: {
        type: 'string',
        enum: ['auto', 'none', 'ccw', 'cw', '180'],
        description: 'For action=import: orientation adjustment before fitting. auto rotates portrait sources 90 degrees counter-clockwise to landscape; inspect first and override cw/ccw/none/180 when needed.',
      },
      fit: {
        type: 'string',
        enum: ['cover', 'contain_blur'],
        description: 'For action=import: cover crops minimally around a focus point to fill the screen; contain_blur keeps every pixel of the picture and fills sides with a blurred cover backdrop.',
      },
      focus: {
        type: 'string',
        enum: ['auto', 'center', 'top', 'bottom', 'left', 'right'],
        description: 'For action=import: crop focus. auto uses detected faces, otherwise center.',
      },
      enhance: {
        type: 'boolean',
        description: 'For action=import: default true. Applies conservative noise-aware denoise, gentle contrast, and edge sharpening after upscaling; false skips restoration.',
      },
    },
    required: ['action'],
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        ok: { type: 'boolean' },
      },
      required: ['ok'],
    },
    render(args, value) {
      const lines = [];
      lines.push(value.ok ? `壁纸操作成功：${value.message || (args.action === 'recommend_status' ? '已读取推荐状态' : args.action)}` : `壁纸操作失败：${value.error || '未知错误'}`);
      if (String(args.action).startsWith('recommend_')) {
        const rec = value.recommendation;
        if (rec) {
          lines.push(`图库 ${rec.libraryCount} 张（至少需 ${rec.minLibrary}）；候选池 ${rec.poolCount}/${rec.poolTarget}；当前展示 ${rec.recommended?.length || 0}/${rec.recommendedCount} 张${rec.aiUsed ? '；已使用模型分析' : '；本地特征分析'}`);
          if (rec.progress) lines.push(`进度：${rec.progress.phase} ${rec.progress.current || 0}/${rec.progress.total || '?'} ${rec.progress.query || ''}`);
          if (rec.analysis) {
            lines.push(`共性总结：${rec.analysis.summaryZh}`);
            lines.push(`主题：${(rec.analysis.themes || []).join('、')}；检索词：${(rec.analysis.queries || []).join(' | ')}`);
          }
          for (const [index, item] of (rec.recommended || []).entries()) {
            lines.push(`推荐 ${index + 1}：${item.title}（${item.sourceDomain}，风格分 ${item.scorePercent}/100）`);
          }
          if (rec.desktop?.active) {
            const remaining = Number.isFinite(rec.desktop.remainingSeconds) ? Math.max(0, Math.ceil(rec.desktop.remainingSeconds / 60)) : rec.desktop.trialMinutes;
            lines.push(`推荐试用中：${rec.desktop.candidate?.title || rec.desktop.candidate?.id}；还剩约 ${remaining} 分钟到期（${rec.desktop.expiresAt}）；到期后自动加入壁纸轮播并切换下一张${rec.desktop.admittedName ? `；已加入轮播 ${rec.desktop.admittedName}` : ''}${rec.desktop.taskPausedByPreview ? '；自动轮换暂缓中，到期或撤销时恢复' : ''}${rec.desktop.canUndo ? '' : '；原壁纸文件当前不可用，暂时无法撤销'}${rec.desktop.expiryError ? `；上次到期处理失败，将重试：${rec.desktop.expiryError}` : ''}`);
          } else if (rec.desktop?.stale) {
            lines.push('上一次推荐试用已被其他桌面壁纸替换；可执行 recommend_undo 结束试用并恢复由试用暂缓的轮换，不会覆盖当前壁纸。');
          } else if (rec.desktop?.lastOutcome) {
            const outcome = rec.desktop.lastOutcome;
            if (outcome.type === 'admitted') lines.push(`最近试用已到期：「${outcome.candidate?.title || '推荐'}」已加入壁纸轮播为 ${outcome.outputName}，并已切换到 ${outcome.nextName}${outcome.warning ? `；轮换恢复提示：${outcome.warning}` : ''}`);
            else if (outcome.type === 'ended') lines.push(`最近试用因桌面壁纸被其他方式更改而结束，未加入轮播${outcome.warning ? `；轮换恢复提示：${outcome.warning}` : ''}`);
          }
          if (value.pendingDecision) {
            lines.push(`需要用户决定：当前试用「${value.pendingDecision.current?.title || value.pendingDecision.current?.id}」尚未到期。请先询问用户是否把它加入壁纸轮播，再用 previousDecision="admit" 或 "discard" 重新调用 recommend_apply。`);
          }
          if (rec.desktopError) lines.push(`桌面预览状态读取提示：${rec.desktopError}`);
        }
        return [{ type: 'text', text: lines.join('\n') }];
      }
      if (args.action === 'analyze') {
        if (value.targetScreen) lines.push(`目标屏幕：${value.targetScreen.width}×${value.targetScreen.height}`);
        for (const item of Array.isArray(value.analysis) ? value.analysis : []) {
          if (!item.ok) {
            lines.push(`分析失败：${item.sourcePath || '未知'}：${item.error || '未知错误'}`);
            continue;
          }
          const boxes = (item.watermarkCandidates || []).map((c, i) => `#${i + 1} [${c.x},${c.y},${c.width},${c.height}] 置信 ${c.confidence}${c.autoApply ? ' 可自动处理' : ''}`);
          lines.push(`图片 ${item.sourcePath}：${item.width}×${item.height}（格式 ${item.format}，EXIF方向 ${item.exifOrientation}）`);
          lines.push(`  建议旋转 ${item.suggestedRotation}；清晰度 ${item.sharpnessEstimate}；噪声估计 ${item.noiseEstimate}`);
          lines.push(`  水印候选提示 ${boxes.length} 个：${boxes.join('；') || '无'}。${boxes.length ? '仅为启发式提示，可能误报；请查看原图/标注预览确认，只有确认的水印才通过 mode=remove + regions 去除。' : '自动检测未发现不代表绝对没有；请目视确认，有则显式指定区域。'}`);
          if (item.previewPath) lines.push(`  标注预览：${item.previewPath}`);
        }
      } else if (args.action === 'import') {
        if (value.ok) {
          const p = value.priority || {};
          lines.push(`优先播放：${p.current || '未知'}；待优先队列：${(p.pending || []).join(', ') || '空'}；之后从 ${p.resumeAfter || '原顺序'} 后继续。`);
          for (const item of Array.isArray(value.imported) ? value.imported : []) {
            const wm = item.watermarks || {};
            const regions = wm.removal?.regions || [];
            const wmText = wm.removed
              ? `先去水印（${wm.source}，${regions.length} 处，${wm.removal.changedAreaPercent}% 像素，${wm.removal.maskMode === 'whole-region-fallback' ? '整块确认区域回退' : '笔画掩码修补'}）`
              : '未执行去水印';
            const rot = item.rotation?.applied || 'none';
            const enh = item.enhancement || {};
            lines.push(`${item.sourcePath} → ${item.outputName}（${item.targetWidth}×${item.targetHeight}）`);
            lines.push(`  ${wmText}；旋转 ${rot}；适配 ${item.fit?.mode} 放大 ${item.fit?.upscaleFactor}×；清晰度 ${enh.sharpnessBefore}→${enh.sharpnessAfter}，去噪 ${enh.denoise}，对比 ${enh.contrast}，锐化 ${enh.unsharpAmount}`);
          }
        }
        for (const item of Array.isArray(value.failed) ? value.failed : []) lines.push(`未处理：${item.sourcePath || '未知'}：${item.error || '未知错误'}`);
        if (value.ignored?.length) lines.push(`忽略：${value.ignored.join(', ')}`);
      }
      const status = value.status;
      if (status) {
        const current = status.current?.name || '（图库外壁纸或未读取到）';
        lines.push(`当前壁纸：${current}${status.current?.inLibrary ? `（第 ${status.current.index + 1}/${status.count} 张）` : ''}`);
        const rotation = status.rotation;
        if (!rotation?.statusKnown) {
          lines.push(`轮换状态暂时无法读取：${rotation?.error || status.platformError || '请重试'}`);
        } else if (rotation.installed) {
          lines.push(`轮换任务：${rotation.taskName}，${rotation.enabled ? '运行中' : '已暂停'}，每 ${rotation.intervalMinutes} 分钟${rotation.nextRunTime ? `，下次 ${rotation.nextRunTime}` : ''}`);
        } else {
        lines.push(`轮换任务：尚未安装（${rotation?.taskName || 'WallpaperCuratorRotate'}）；可执行 resume 启用，当前保存间隔 ${rotation?.intervalMinutes ?? '未知'} 分钟`);
        }
        if (status.platformError || rotation?.error) lines.push(`状态读取提示：${status.platformError || rotation.error}`);
        if (Array.isArray(rotation?.priorityQueue) && rotation.priorityQueue.length) lines.push(`新图优先队列（${rotation.priorityQueue.length} 张待播）：${rotation.priorityQueue.join(', ')}`);
        if (Array.isArray(status.images)) lines.push(`图库（${status.images.length} 张，${status.libraryDir}）：${status.images.join(', ') || '空'}`);
      }
      return [{ type: 'text', text: lines.join('\n') }];
    },
  },
  async execute(args) {
    if (!args || typeof args !== 'object' || typeof args.action !== 'string') {
      throw new Error('action must be a string');
    }
    if (!ACTIONS.includes(args.action)) throw new Error(`unsupported action: ${String(args.action)}`);
    if (args.action === 'select') {
      if (args.name !== undefined && typeof args.name !== 'string') throw new Error('name must be a string');
      if (args.index !== undefined && !Number.isInteger(args.index)) throw new Error('index must be an integer');
      if (args.name === undefined && args.index === undefined) throw new Error('select requires name or index');
    }
    if (args.action === 'recommend_apply' && args.previousDecision !== undefined && !['admit', 'discard'].includes(args.previousDecision)) {
      throw new Error('previousDecision must be "admit" or "discard"');
    }
    if (args.action === 'interval' && (typeof args.minutes !== 'number' || !Number.isInteger(args.minutes))) {
      throw new Error('interval requires minutes as an integer');
    }
    if (args.action === 'analyze' || args.action === 'import') {
      if (args.paths !== undefined && (!Array.isArray(args.paths) || args.paths.some((p) => typeof p !== 'string'))) {
        throw new Error('paths must be an array of strings');
      }
      if (args.action === 'import' && args.watermarks !== undefined && !Array.isArray(args.watermarks)) {
        throw new Error('watermarks must be an array');
      }
      if (args.enhance !== undefined && typeof args.enhance !== 'boolean') throw new Error('enhance must be a boolean');
    }
    const manager = this?.manager;
    if (!manager) throw new Error('Wallpaper Studio is not initialized');
    return manager.applyAction(args.action, {
      id: args.id,
      previousDecision: args.previousDecision,
      name: args.name,
      index: args.index,
      minutes: args.minutes,
      paths: args.paths,
      watermarks: args.watermarks,
      rotation: args.rotation,
      fit: args.fit,
      focus: args.focus,
      enhance: args.enhance,
    });
  },
};

function makeAdvisor(ctx) {
  return async (info) => {
    const get = (name) => (typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]);
    const llm = get('llm');
    const defaults = get('agentDefaultModel');
    const selection = defaults && typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null;
    if (!llm || typeof llm.stream !== 'function' || !selection || !selection.provider || !selection.model) return null;
    const system = [
      'You are a careful visual style analyst for a personal Windows wallpaper library.',
      'You receive only filenames and deterministic aggregate visual statistics; no pictures or personal data are uploaded.',
      'Infer a concise shared theme and visual style, acknowledge when the library is mixed, and never invent details not supported by the filenames/statistics.',
      'Output one valid JSON object only, no markdown fences.',
    ].join(' ');
    const schema = {
      summaryZh: '80-160字中文共性总结',
      summaryEn: 'concise English summary',
      themes: ['2-6 short English theme labels'],
      keywords: ['6-10 English search/theme keywords'],
      queries: ['2-5 distinct English Bing Images wallpaper search queries, each 2-4 common words (like "anime landscape wallpaper"), no site: operator, no resolution numbers'],
    };
    const prompt = [
      'Analyze this wallpaper rotation library and design safe image-search queries for similar wallpapers.',
      'Return exactly this JSON shape: ' + JSON.stringify(schema),
      'Safety/style constraints for queries: general wallpaper/art/scenery/character illustration only; no celebrities, NSFW, gore, logos, brand trademarks, text/typography templates, or watermark-removal intent.',
      'Library count: ' + info.libraryCount,
      'Filenames: ' + JSON.stringify(info.filenames),
      'Local filename keywords: ' + JSON.stringify(info.localKeywords),
      'Aggregate visual features (normalized 0..1): ' + JSON.stringify(info.style),
      'Style tags: ' + JSON.stringify(info.styleTags),
      'Dominant palette: ' + JSON.stringify(info.palette),
      'Local summary: ' + info.fallbackSummaryZh,
    ].join('\n');
    let text = '';
    for await (const chunk of llm.stream({
      provider: selection.provider,
      model: selection.model,
      sessionId: 'wallpaper-curator-recommend',
      purpose: 'wallpaper-curator-recommend',
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      temperature: 0.3,
      maxTokens: 1600,
      signal: AbortSignal.timeout(80_000),
    })) {
      if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
      if (chunk && chunk.type === 'finish' && chunk.reason && chunk.reason.kind === 'error') {
        throw new Error(chunk.reason.failure?.message || 'model stream error');
      }
    }
    let raw = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('advisor returned no JSON object');
    return JSON.parse(raw.slice(start, end + 1));
  };
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{wallpaperDir?: string, dataDir?: string, taskName?: string, defaultIntervalMinutes?: number, importDir?: string, pythonExecutable?: string, imageScript?: string, useAiRecommendations?: boolean}} config
 */
export function apply(ctx, config = {}) {
  const home = os.homedir();
  const wallpaperDir = config.wallpaperDir || path.join(home, 'Pictures', 'Wallpapers');
  const dataDir = config.dataDir || path.join(home, 'AppData', 'Local', 'dsh-wallpaper-curator');
  const taskName = config.taskName || 'WallpaperCuratorRotate';
  const defaultIntervalMinutes = config.defaultIntervalMinutes ?? 30;
  const backend = new WindowsBackend({ taskName, dataDir, wallpaperDir });
  const imagePipeline = new ImagePipeline({
    python: config.pythonExecutable || 'python',
    script: config.imageScript,
  });
  const recommendLog = async (message) => {
    try {
      const file = path.join(dataDir, 'logs', 'recommend.log');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.appendFile(file, `${new Date().toISOString()} ${String(message).slice(0, 800)}\n`, 'utf8');
    } catch {
      /* recommendation diagnostics are best effort */
    }
  };
  const recommender = new RecommendationEngine({
    dataDir,
    pipeline: imagePipeline,
    advisor: config.useAiRecommendations === false ? null : makeAdvisor(ctx),
    log: recommendLog,
  });
  const preview = new DesktopPreview({
    dataDir,
    backend,
    recommender,
    log: recommendLog,
  });
  const manager = new WallpaperManager({
    wallpaperDir,
    dataDir,
    taskName,
    defaultIntervalMinutes,
    importDir: config.importDir || path.join(dataDir, 'inbox'),
    imagePipeline,
    recommender,
    preview,
  }, backend);
  void preview.start().catch((error) => recommendLog(`preview scheduler start failed: ${errorMessage(error)}`));
  ctx.effect(() => () => preview.clearTimer(), 'wallpaper-studio: recommendation trial timer');

  const disposeRoute = ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: makeHandler(manager) });
  ctx.effect(() => disposeRoute, 'wallpaper-studio: HTTP API');

  // A raw ToolDefinition avoids importing a Harness package from this linked
  // workspace bundle. The bound manager is the same one used by the HTTP API.
  const tool = { ...toolDefinition, execute: toolDefinition.execute.bind({ manager }) };
  const disposeTool = ctx.tools.register(tool);
  ctx.effect(() => disposeTool, 'wallpaper-curator: wallpaper_curator tool');
}
