/**
 * Node bridge to the local Python image pipeline and input-path resolver.
 * Python/Pillow/OpenCV are only used for explicit analyze/import actions.
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export const SUPPORTED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff']);
export const MAX_BATCH_IMAGES = 20;

export async function resolveImageInputs(paths, options = {}) {
  const max = Math.min(MAX_BATCH_IMAGES, Math.max(1, Number(options.max) || MAX_BATCH_IMAGES));
  const defaultDir = options.defaultDir || path.join(options.dataDir || process.cwd(), 'inbox');
  const requested = Array.isArray(paths) && paths.length > 0 ? paths : [defaultDir];
  if (requested.length === 0 || requested.some((p) => typeof p !== 'string' || !p.trim())) {
    throw new Error('paths must be a non-empty array of file or folder paths');
  }
  const files = [];
  const seen = new Set();
  const ignored = [];
  const addFile = (fullPath, explicit) => {
    const ext = path.extname(fullPath).toLowerCase();
    if (!SUPPORTED_IMAGE_EXTENSIONS.has(ext)) {
      if (explicit) ignored.push(fullPath);
      return;
    }
    const key = path.resolve(fullPath).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    files.push(path.resolve(fullPath));
  };
  for (const raw of requested) {
    const target = path.resolve(raw.trim());
    let stat;
    try {
      stat = await fs.stat(target);
    } catch (error) {
      throw new Error(`找不到图片或文件夹：${target}`);
    }
    if (stat.isDirectory()) {
      const entries = await fs.readdir(target, { withFileTypes: true });
      const names = entries.filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      for (const name of names) addFile(path.join(target, name), false);
    } else if (stat.isFile()) {
      addFile(target, true);
    } else {
      throw new Error(`不是普通文件或文件夹：${target}`);
    }
  }
  if (files.length === 0) {
    throw new Error(`没有找到支持的图片（jpg/jpeg/png/webp/bmp/tif）。${ignored.length ? `忽略：${ignored.join(', ')}` : `请检查文件夹：${requested.join(', ')}`}`);
  }
  if (files.length > max) throw new Error(`一次最多处理 ${max} 张图片，本次找到 ${files.length} 张；请分批提供。`);
  return { files, ignored, defaultDir, usedDefaultDir: !(Array.isArray(paths) && paths.length > 0) };
}

export class ImagePipeline {
  constructor(options = {}) {
    this.python = options.python || 'python';
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    this.script = path.resolve(options.script || path.join(moduleDir, 'image_pipeline.py'));
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 180000;
  }

  async run(mode, request) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaper-curator-pipeline-'));
    const requestPath = path.join(work, 'request.json');
    const reportPath = path.join(work, 'report.json');
    await fs.writeFile(requestPath, JSON.stringify(request, null, 2), 'utf8');
    try {
      let stdout = '';
      let stderr = '';
      let failure = null;
      try {
        const result = await execFileAsync(this.python, ['-X', 'utf8', this.script, mode, '--request', requestPath, '--output', reportPath], {
          windowsHide: true,
          timeout: this.timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
          encoding: 'utf8',
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        });
        stdout = result.stdout || '';
        stderr = result.stderr || '';
      } catch (error) {
        failure = error;
        stdout = error?.stdout || '';
        stderr = error?.stderr || '';
      }
      let report = null;
      try {
        report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
      } catch {
        /* explained below */
      }
      if (!report) {
        const detail = String(stderr || stdout || failure?.message || '没有生成报告').replace(/\s+/g, ' ').trim();
        throw new Error(`图片处理脚本 ${mode} 没有返回报告：${detail.slice(0, 700)}`);
      }
      if (!report.ok) throw new Error(report.error || '图片处理脚本报告失败');
      return report;
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async analyze(inputs, options) {
    const previewDir = path.join(options.dataDir, 'previews', 'analysis', `${Date.now()}-${process.pid}`);
    await fs.mkdir(previewDir, { recursive: true });
    return this.run('analyze', {
      inputs: inputs.map((file) => ({ path: file })),
      targetWidth: options.targetWidth,
      targetHeight: options.targetHeight,
      previewDir,
    });
  }

  async analyzeStyle(inputs) {
    return this.run('style', { inputs: inputs.map((file) => ({ path: file })) });
  }

  async process(inputs, options) {
    return this.run('process', {
      inputs,
      targetWidth: options.targetWidth,
      targetHeight: options.targetHeight,
      outputDir: options.outputDir,
      startNumber: options.startNumber,
      rotation: options.rotation || 'auto',
      fit: options.fit || 'cover',
      focus: options.focus || 'auto',
      enhance: options.enhance !== false,
      previewDir: options.previewDir || null,
    });
  }
}
