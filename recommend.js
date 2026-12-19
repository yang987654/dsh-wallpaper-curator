/**
 * AI-assisted wallpaper recommendations.
 *
 * - Summarizes local library commonality from deterministic visual features
 *   plus an optional text-model advisor (filenames + statistics only; source
 *   images are not uploaded to the model for this step).
 * - Searches public image results on Bing Images, downloads a candidate set,
 *   and runs it through the same local rotate/fit/enhance pipeline.
 * - Keeps a persistent processed pool of exactly 50 candidates and serves
 *   10 recommendations at a time. Refresh rotates through the pool.
 *
 * Public web images remain the property of their authors. The UI shows the
 * source domain and keeps this as a personal wallpaper suggestion feature.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const POOL_TARGET = 50;
export const RECOMMEND_COUNT = 10;
export const MIN_LIBRARY = 20;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_DOWNLOAD_BYTES = 28 * 1024 * 1024;
const MAX_SEARCH_RESULTS = 420;
// These short queries were checked to return actual wallpaper result pages.
// Model suggestions are still tried first, but these keep the pool buildable
// even when a provider's image search serves unrelated fallback content.
const HOUSE_QUERIES = [
  'anime landscape wallpaper',
  'anime desktop wallpaper',
  'landscape wallpaper',
  'beautiful landscape wallpaper',
  'nature landscape wallpaper',
  'hd landscape wallpaper',
];
const STYLE_KEYS = ['brightness', 'saturation', 'colorfulness', 'warmth', 'contrast', 'edgeDensity', 'sharpness', 'labA', 'labB', 'hueSin', 'hueCos'];
const FEATURE_WEIGHTS = {
  brightness: 0.12,
  saturation: 0.12,
  colorfulness: 0.12,
  warmth: 0.10,
  contrast: 0.10,
  edgeDensity: 0.10,
  sharpness: 0.08,
  labA: 0.07,
  labB: 0.07,
  hueSin: 0.06,
  hueCos: 0.06,
};
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'you', 'are', 'wallpaper', 'wallpapers',
  'background', 'backgrounds', 'image', 'images', 'picture', 'pictures', 'free', 'best', 'top', 'hd',
  '4k', '5k', '8k', 'desktop', 'ultra', 'high', 'quality', 'resolution', 'wallpapershome', 'wallpaperaccess',
  'com', 'www', 'http', 'https', 'html', 'jpg', 'png', 'jpeg', 'webp', 'page', 'all', 'more', 'about',
  'will', 'have', 'into', 'their', 'they', 'them', 'then', 'than', 'when', 'where', 'which', 'what',
  'also', 'been', 'being', 'over', 'under', 'after', 'before', 'other', 'only', 'just', 'like', 'some',
]);

function hashHex(value, length = 64) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, length);
}

function normalizeText(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value) {
  return normalizeText(value)
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

export function styleTagsFor(features) {
  const tags = [];
  tags.push(features.brightness < 0.34 ? 'dark' : features.brightness > 0.67 ? 'bright' : 'balanced');
  tags.push(features.saturation > 0.42 ? 'vivid' : features.saturation < 0.20 ? 'muted' : 'natural');
  tags.push(features.warmth > 0.58 ? 'warm' : features.warmth < 0.42 ? 'cool' : 'neutral');
  tags.push(features.colorfulness > 0.55 ? 'colorful' : features.colorfulness < 0.28 ? 'soft' : 'moderate');
  tags.push(features.edgeDensity > 0.55 ? 'detailed' : features.edgeDensity < 0.24 ? 'clean' : 'textured');
  tags.push(features.sharpness > 0.55 ? 'crisp' : features.sharpness < 0.26 ? 'soft-focus' : 'balanced-focus');
  return tags;
}

export function meanStyle(featureList) {
  const mean = {};
  for (const key of STYLE_KEYS) {
    const sum = featureList.reduce((acc, item) => acc + (Number(item?.[key]) || 0), 0);
    mean[key] = round4(sum / Math.max(1, featureList.length));
  }
  return mean;
}

function aggregatePalette(featureList) {
  const totals = new Map();
  for (const feature of featureList) {
    for (const entry of Array.isArray(feature?.palette) ? feature.palette : []) {
      if (!entry || typeof entry.hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(entry.hex)) continue;
      totals.set(entry.hex.toLowerCase(), (totals.get(entry.hex.toLowerCase()) || 0) + (Number(entry.share) || 0));
    }
  }
  const sum = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hex, share]) => ({ hex, share: round4(share / sum) }));
}

function styleSimilarity(candidateStyle, libraryStyle) {
  let distance = 0;
  let totalWeight = 0;
  for (const [key, weight] of Object.entries(FEATURE_WEIGHTS)) {
    const a = Number(candidateStyle?.[key]);
    const b = Number(libraryStyle?.[key]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    distance += Math.min(1, Math.abs(a - b)) * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? Math.max(0, Math.min(1, 1 - distance / totalWeight)) : 0.5;
}

export function semanticMatch(candidate, analysis) {
  const haystack = new Set(tokenize(`${candidate.title || ''} ${candidate.description || ''} ${candidate.pageUrl || ''}`));
  const wanted = new Set(tokenize(`${(analysis.keywords || []).join(' ')} ${(analysis.themes || []).join(' ')}`));
  if (wanted.size === 0 || haystack.size === 0) return { score: 0.35, matches: [] };
  const matches = [...wanted].filter((token) => haystack.has(token));
  return { score: Math.min(1, 0.22 + matches.length / Math.max(2, Math.min(4, wanted.size))), matches };
}

export function scoreCandidate(candidate, analysis) {
  const styleSimilarityValue = styleSimilarity(candidate.style, analysis.style);
  const semantic = semanticMatch(candidate, analysis);
  const score = 0.55 * styleSimilarityValue + 0.45 * semantic.score;
  const reasons = [];
  if (semantic.matches.length > 0) reasons.push('theme');
  const brightClose = Math.abs((candidate.style?.brightness ?? 0) - analysis.style.brightness);
  const satClose = Math.abs((candidate.style?.saturation ?? 0) - analysis.style.saturation);
  const warmClose = Math.abs((candidate.style?.warmth ?? 0) - analysis.style.warmth);
  if (brightClose < 0.16 && satClose < 0.20) reasons.push('palette');
  if (warmClose < 0.13) reasons.push('tone');
  if (Math.abs((candidate.style?.edgeDensity ?? 0) - analysis.style.edgeDensity) < 0.2) reasons.push('detail');
  if (reasons.length === 0) reasons.push('style');
  return { score: round4(score), styleSimilarity: round4(styleSimilarityValue), semantic: round4(semantic.score), reasons: reasons.slice(0, 3) };
}

export function rankCandidates(candidates) {
  const remaining = [...candidates];
  const ranked = [];
  const domainCounts = new Map();
  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestAdjusted = -Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const seen = domainCounts.get(candidate.sourceDomain) || 0;
      const adjusted = candidate.score - Math.min(0.12, seen * 0.018);
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIndex = index;
      }
    }
    const [picked] = remaining.splice(bestIndex, 1);
    domainCounts.set(picked.sourceDomain, (domainCounts.get(picked.sourceDomain) || 0) + 1);
    ranked.push(picked.id);
  }
  return ranked;
}

function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function privateIPv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b] = parts;
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function privateAddress(address) {
  const value = String(address || '').toLowerCase();
  if (isIP(value) === 4) return privateIPv4(value);
  if (isIP(value) === 6) {
    if (value === '::1' || value === '::') return true;
    if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    if (mapped) return privateIPv4(mapped[1]);
    if (value.startsWith('::ffff:')) {
      const rest = value.slice(7);
      if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(rest)) {
        const parts = rest.split(':').map((x) => parseInt(x, 16));
        return privateIPv4([(parts[0] >> 8) & 255, parts[0] & 255, (parts[1] >> 8) & 255, parts[1] & 255].join('.'));
      }
    }
  }
  return true;
}

export class RecommendationEngine {
  constructor(options) {
    if (!options || !options.dataDir || !options.pipeline) throw new Error('recommendation engine requires dataDir and pipeline');
    this.dataDir = path.resolve(options.dataDir);
    this.root = path.join(this.dataDir, 'recommendations');
    this.poolDir = path.join(this.root, 'pool');
    this.stateFile = path.join(this.root, 'state.json');
    this.lastRunFile = path.join(this.root, 'last-run.json');
    this.pipeline = options.pipeline;
    this.advisor = typeof options.advisor === 'function' ? options.advisor : null;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.random = typeof options.random === 'function' ? options.random : Math.random;
    this.now = typeof options.now === 'function' ? options.now : (() => new Date());
    this.log = typeof options.log === 'function' ? options.log : async () => {};
    this.progress = null;
    this.building = null;
    this.dnsCache = new Map();
  }

  async readState() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.stateFile, 'utf8'));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.candidates) || !Array.isArray(parsed.order)) throw new Error('bad shape');
      return parsed;
    } catch {
      return null;
    }
  }

  async readLastRun() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.lastRunFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        ok: parsed.ok === true,
        error: typeof parsed.error === 'string' ? parsed.error.slice(0, 800) : null,
        code: typeof parsed.code === 'string' ? parsed.code : null,
        finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
      };
    } catch {
      return null;
    }
  }

  async recordLastRun(entry) {
    try {
      await this.writeAtomic(this.lastRunFile, JSON.stringify({
        ok: Boolean(entry.ok),
        error: entry.ok ? null : String(entry.error || 'unknown recommendation failure').slice(0, 800),
        code: entry.ok ? null : (entry.code || null),
        finishedAt: this.now().toISOString(),
      }, null, 2) + '\n');
    } catch {
      /* diagnostics are best effort; the active window still receives the error */
    }
  }

  async writeAtomic(target, content) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, content, 'utf8');
    await fs.rename(tmp, target);
  }

  async validCandidates(state) {
    if (!state || !Array.isArray(state.candidates)) return [];
    const ok = [];
    for (const candidate of state.candidates) {
      if (!candidate || typeof candidate.filename !== 'string' || path.basename(candidate.filename) !== candidate.filename) continue;
      try {
        const stat = await fs.stat(path.join(this.poolDir, candidate.filename));
        if (stat.isFile() && stat.size > 4096) ok.push(candidate);
      } catch {
        /* a missing pool file means the pool needs replenishing */
      }
    }
    return ok;
  }

  async status(images = []) {
    const state = await this.readState();
    const lastRun = await this.readLastRun();
    const valid = await this.validCandidates(state);
    const validIds = new Set(valid.map((candidate) => candidate.id));
    const byId = new Map(valid.map((candidate) => [candidate.id, candidate]));
    const batchIds = state && Array.isArray(state.currentBatch)
      ? state.currentBatch.filter((id) => validIds.has(id))
      : [];
    const ready = Boolean(state && state.analysis && valid.length >= POOL_TARGET && batchIds.length === RECOMMEND_COUNT);
    const recommended = ready ? batchIds.map((id) => {
      const candidate = byId.get(id);
      return {
        id,
        title: candidate.title || 'Recommended wallpaper',
        sourceDomain: candidate.sourceDomain,
        sourceTitle: candidate.pageTitle || candidate.sourceDomain,
        scorePercent: Math.round(candidate.score * 100),
        reasons: candidate.reasons || ['style'],
        tags: (candidate.style?.styleTags || []).slice(0, 3),
        dominantColor: candidate.style?.dominantColor || '#808080',
      };
    }) : [];
    return {
      eligible: images.length >= MIN_LIBRARY,
      libraryCount: images.length,
      minLibrary: MIN_LIBRARY,
      poolTarget: POOL_TARGET,
      poolCount: valid.length,
      recommendedCount: RECOMMEND_COUNT,
      ready,
      builtAt: ready ? state.createdAt : null,
      updatedAt: ready ? state.updatedAt : null,
      aiUsed: Boolean(ready && state.analysis.aiUsed),
      analysis: ready ? state.analysis : null,
      batchNumber: ready ? (Number.isInteger(state.batchSerial) ? state.batchSerial : state.cycle) : 0,
      batchOffset: ready ? Math.max(0, state.cursor - batchIds.length) : 0,
      recommended,
      progress: this.progress ? { ...this.progress } : null,
      busy: Boolean(this.building),
      lastRun,
    };
  }

  /** Resolve a recommendation to its processed file plus display metadata. */
  async poolItem(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{16,64}$/.test(id)) return null;
    const state = await this.readState();
    const candidate = state?.candidates?.find((entry) => entry.id === id);
    if (!candidate || typeof candidate.filename !== 'string' || path.basename(candidate.filename) !== candidate.filename) return null;
    const file = path.join(this.poolDir, candidate.filename);
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size <= 4096) return null;
      return {
        file,
        candidate: {
          id,
          title: candidate.title || 'Recommended wallpaper',
          sourceDomain: candidate.sourceDomain || 'unknown',
          scorePercent: Math.round(Number(candidate.score || 0) * 100),
        },
      };
    } catch {
      return null;
    }
  }

  async poolFilePath(id) {
    const item = await this.poolItem(id);
    return item ? item.file : null;
  }

  setProgress(update) {
    this.progress = { ...(this.progress || { startedAt: this.now().toISOString() }), ...update };
  }

  async analyzeLibrary(images) {
    this.setProgress({ phase: 'analyze', current: 0, total: images.length });
    const report = await this.pipeline.analyzeStyle(images);
    const okItems = report.items.filter((item) => item.ok && item.style);
    if (okItems.length === 0) throw new Error('无法读取图库图片的视觉特征');
    const features = okItems.map((item) => item.style);
    const mean = meanStyle(features);
    const palette = aggregatePalette(features);
    const tags = styleTagsFor(mean);
    const tokenCounts = new Map();
    for (const file of images) {
      const base = path.basename(file).replace(/^w\d+_/i, '').replace(/\.[^.]+$/, '');
      for (const token of tokenize(base)) tokenCounts.set(token, (tokenCounts.get(token) || 0) + 1);
    }
    const filenameKeywords = [...tokenCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([token]) => token);
    const style = { ...mean, styleTags: tags, palette, analyzedImages: features.length };
    const zhBright = mean.brightness < 0.34 ? '偏暗' : mean.brightness > 0.67 ? '明亮' : '明暗均衡';
    const zhSat = mean.saturation > 0.42 ? '高饱和' : mean.saturation < 0.20 ? '低饱和' : '自然饱和';
    const zhWarm = mean.warmth > 0.58 ? '偏暖' : mean.warmth < 0.42 ? '偏冷' : '冷暖中性';
    const zhDetail = mean.edgeDensity > 0.55 ? '细节丰富' : mean.edgeDensity < 0.24 ? '画面简洁' : '细节适中';
    const fallback = {
      summaryZh: `图库以${zhBright}、${zhSat}、${zhWarm}的${zhDetail}画面为主，整体色彩丰富度${mean.colorfulness > 0.55 ? '较高' : mean.colorfulness < 0.28 ? '较低' : '适中'}。`,
      summaryEn: `The library leans ${tags[0]}, ${tags[1]} and ${tags[2]}, with ${tags[4]} framing and a ${tags[3]} color character.`,
      themes: ['anime illustration', 'fantasy wallpaper', 'scenic landscape'],
      keywords: filenameKeywords.length > 0 ? [...new Set([...filenameKeywords, 'anime', 'fantasy', 'wallpaper'])].slice(0, 8) : ['anime', 'fantasy', 'landscape', 'wallpaper'],
      queries: [...HOUSE_QUERIES],
    };
    let advised = null;
    if (this.advisor) {
      try {
        const suggestion = await this.advisor({
          filenames: images.map((file) => path.basename(file)),
          localKeywords: filenameKeywords,
          style: mean,
          styleTags: tags,
          palette,
          fallbackSummaryZh: fallback.summaryZh,
          fallbackSummaryEn: fallback.summaryEn,
          libraryCount: images.length,
        });
        if (suggestion && typeof suggestion === 'object') {
          const queries = Array.isArray(suggestion.queries)
            ? suggestion.queries.filter((q) => typeof q === 'string' && q.trim().length >= 3).map((q) => q.trim().slice(0, 110)).slice(0, 6)
            : [];
          if (queries.length >= 3) {
            advised = {
              summaryZh: typeof suggestion.summaryZh === 'string' && suggestion.summaryZh.trim() ? suggestion.summaryZh.trim().slice(0, 500) : fallback.summaryZh,
              summaryEn: typeof suggestion.summaryEn === 'string' && suggestion.summaryEn.trim() ? suggestion.summaryEn.trim().slice(0, 500) : fallback.summaryEn,
              themes: Array.isArray(suggestion.themes) ? suggestion.themes.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 48)).slice(0, 6) : fallback.themes,
              keywords: Array.isArray(suggestion.keywords) ? suggestion.keywords.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, 10) : fallback.keywords,
              queries: queries.slice(0, 6),
            };
          }
        }
      } catch (error) {
        await this.log(`recommend advisor failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const chosen = advised || fallback;
    const queries = [...new Set([...(chosen.queries || []), ...HOUSE_QUERIES].map((q) => q.trim()).filter(Boolean))].slice(0, 10);
    return {
      builtAt: this.now().toISOString(),
      libraryCount: images.length,
      aiUsed: Boolean(advised),
      summaryZh: chosen.summaryZh,
      summaryEn: chosen.summaryEn,
      themes: Array.isArray(chosen.themes) && chosen.themes.length > 0 ? chosen.themes : fallback.themes,
      keywords: Array.isArray(chosen.keywords) && chosen.keywords.length > 0 ? chosen.keywords : fallback.keywords,
      queries,
      filenameKeywords,
      style,
    };
  }

  async isSafeRemoteUrl(raw) {
    let url;
    try { url = new URL(raw); } catch { return false; }
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (isIP(host)) return !privateAddress(host);
    const cached = this.dnsCache.get(host);
    if (cached) return cached;
    let safe = false;
    try {
      const addresses = await lookup(host, { all: true });
      safe = addresses.length > 0 && addresses.every((entry) => !privateAddress(entry.address));
    } catch {
      safe = false;
    }
    if (this.dnsCache.size > 400) this.dnsCache.clear();
    this.dnsCache.set(host, safe);
    return safe;
  }

  async searchBing(query, first = 0) {
    const url = 'https://www.bing.com/images/async?q=' + encodeURIComponent(query) + '&first=' + first + '&count=35&mmasync=1';
    const response = await this.fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new Error(`Bing Images HTTP ${response.status}`);
    const html = await response.text();
    const results = [];
    const re = /m="([^"]+)"/g;
    let match;
    while ((match = re.exec(html)) !== null) {
      let meta;
      try { meta = JSON.parse(decodeHtml(match[1])); } catch { continue; }
      if (!meta || typeof meta.murl !== 'string' || !/^https?:\/\//i.test(meta.murl)) continue;
      const title = normalizeText(meta.t || '').slice(0, 180);
      const description = normalizeText(meta.desc || '').slice(0, 240);
      const pageUrl = typeof meta.purl === 'string' && /^https?:\/\//i.test(meta.purl) ? meta.purl : '';
      let sourceDomain = '';
      try { sourceDomain = new URL(pageUrl || meta.murl).hostname.replace(/^www\./i, ''); } catch { sourceDomain = 'unknown'; }
      results.push({
        sourceUrl: meta.murl,
        thumbnailUrl: typeof meta.turl === 'string' ? meta.turl : null,
        pageUrl,
        sourceDomain,
        title,
        description,
        pageTitle: title,
        query,
        mid: String(meta.mid || ''),
        md5: String(meta.md5 || ''),
      });
    }
    return results;
  }

  async collectSearchQueue(queries, skipUrls = new Set()) {
    const seenUrl = new Set();
    const seenMid = new Set();
    const perQuery = queries.map(() => []);
    let total = 0;
    for (let qi = 0; qi < queries.length; qi += 1) {
      if (total >= MAX_SEARCH_RESULTS) break;
      this.setProgress({ phase: 'search', current: qi + 1, total: queries.length, query: queries[qi], found: total });
      try {
        const rows = await this.searchBing(queries[qi], 0);
        for (const row of rows) {
          if (!this.isRelevantWallpaperResult(row, queries[qi])) continue;
          const urlKey = row.sourceUrl.toLowerCase();
          const midKey = row.mid || row.md5 || urlKey;
          if (seenUrl.has(urlKey) || seenMid.has(midKey) || skipUrls.has(urlKey)) continue;
          seenUrl.add(urlKey);
          seenMid.add(midKey);
          perQuery[qi].push(row);
          total += 1;
        }
      } catch (error) {
        await this.log(`Bing search failed for "${queries[qi]}": ${error instanceof Error ? error.message : String(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    // Interleave queries so the first downloads are not dominated by one query.
    const queue = [];
    const maxRows = Math.max(0, ...perQuery.map((rows) => rows.length));
    for (let i = 0; i < maxRows; i += 1) {
      for (const rows of perQuery) if (i < rows.length) queue.push(rows[i]);
    }
    return queue;
  }

  isRelevantWallpaperResult(row, query) {
    const haystack = `${row.title || ''} ${row.pageUrl || ''} ${row.sourceUrl || ''}`.toLowerCase();
    const wallpaperLike = /wallpaper|4kwall|wallhaven|wallpapertag|wallpaperaccess|wallpapersafari|wallpapers\.com/i.test(haystack);
    if (!wallpaperLike) return false;
    const wanted = tokenize(query);
    if (wanted.length === 0) return true;
    return wanted.some((token) => haystack.includes(token));
  }

  async downloadOne(row, originalsDir) {
    if (!(await this.isSafeRemoteUrl(row.sourceUrl))) return { ok: false, error: 'unsafe or unresolvable host' };
    const response = await this.fetchImpl(row.sourceUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.8',
        ...(row.pageUrl ? { 'Referer': row.pageUrl } : {}),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(16000),
    });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const finalUrl = response.url || row.sourceUrl;
    if (!(await this.isSafeRemoteUrl(finalUrl))) return { ok: false, error: 'unsafe redirect host' };
    const lengthHeader = Number(response.headers.get('content-length') || 0);
    if (lengthHeader > MAX_DOWNLOAD_BYTES) return { ok: false, error: 'too large' };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 4096 || buffer.length > MAX_DOWNLOAD_BYTES) return { ok: false, error: 'bad size' };
    // Reject obvious HTML/JSON error pages before they reach PIL.
    const preview = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
    if (preview.startsWith('<!doctype') || preview.startsWith('<html') || preview.startsWith('{')) return { ok: false, error: 'not an image' };
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const file = path.join(originalsDir, `orig-${sha256.slice(0, 20)}.img`);
    await fs.writeFile(file, buffer, { flag: 'wx' });
    return { ok: true, path: file, sha256, bytes: buffer.length, finalUrl };
  }

  async build(images, options = {}) {
    if (this.building) throw Object.assign(new Error('推荐正在生成中，请稍候'), { code: 'error.recommend.busy' });
    if (!Array.isArray(images) || images.length < MIN_LIBRARY) {
      throw Object.assign(new Error(`图库至少需要 ${MIN_LIBRARY} 张照片，当前 ${Array.isArray(images) ? images.length : 0} 张`), { code: 'error.recommend.needMore' });
    }
    const task = this._build(images, options);
    this.building = task.catch(() => {});
    try {
      const result = await task;
      await this.recordLastRun({ ok: true });
      this.building = null;
      this.progress = null;
      return { ...result, recommendation: await this.status(images) };
    } catch (error) {
      await this.recordLastRun({ ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code || null });
      this.building = null;
      throw error;
    } finally {
      this.progress = null;
    }
  }

  async _build(images, options = {}) {
    const startedAt = this.now();
    const targetWidth = Number.isInteger(options.targetWidth) && options.targetWidth >= 320 ? options.targetWidth : 1707;
    const targetHeight = Number.isInteger(options.targetHeight) && options.targetHeight >= 240 ? options.targetHeight : 1067;
    this.progress = { phase: 'prepare', startedAt: startedAt.toISOString(), current: 0, total: images.length };
    const analysis = await this.analyzeLibrary(images);
    await this.log(`recommend analyze done aiUsed=${analysis.aiUsed} queries=${analysis.queries.join(' | ').slice(0, 300)}`);
    const oldState = await this.readState();
    const oldUrls = new Set((oldState?.candidates || []).map((candidate) => String(candidate.sourceUrl || '').toLowerCase()).filter(Boolean));
    const queue = await this.collectSearchQueue(analysis.queries, oldUrls);
    if (queue.length === 0) throw new Error('在线图片检索没有返回可用结果，请检查网络后重试');
    await this.log(`recommend search queue=${queue.length}`);
    const buildDir = path.join(this.root, `build-${Date.now()}-${Math.floor(this.random() * 1e6)}`);
    const originalsDir = path.join(buildDir, 'originals');
    const poolDir = path.join(buildDir, 'pool');
    await fs.mkdir(originalsDir, { recursive: true });
    await fs.mkdir(poolDir, { recursive: true });
    const candidates = [];
    const seenHashes = new Set();
    let nextNumber = 1;
    let cursor = 0;
    let downloadAttempts = 0;
    try {
      while (candidates.length < POOL_TARGET && cursor < queue.length) {
        const needed = POOL_TARGET - candidates.length;
        this.setProgress({ phase: 'download', current: candidates.length, total: POOL_TARGET, found: queue.length - cursor });
        const slice = queue.slice(cursor, Math.min(queue.length, cursor + Math.max(8, Math.min(14, needed + 5))));
        cursor += slice.length;
        // Small download concurrency: gentle on public hosts and quick to finish.
        const downloaded = [];
        for (let pos = 0; pos < slice.length; pos += 5) {
          const part = slice.slice(pos, pos + 5);
          const settled = await Promise.all(part.map(async (row) => {
            downloadAttempts += 1;
            try { return { row, ...(await this.downloadOne(row, originalsDir)) }; } catch (error) { return { row, ok: false, error: error instanceof Error ? error.message : String(error) }; }
          }));
          for (const entry of settled) {
            if (entry.ok) {
              if (seenHashes.has(entry.sha256)) {
                await fs.rm(entry.path, { force: true }).catch(() => {});
                continue;
              }
              seenHashes.add(entry.sha256);
              entry.downloadedPath = entry.path;
              downloaded.push(entry);
            }
          }
        }
        if (downloaded.length === 0) continue;
        const inputs = downloaded.map((entry) => ({ path: entry.path, watermarks: { mode: 'none' } }));
        const report = await this.pipeline.process(inputs, {
          targetWidth,
          targetHeight,
          outputDir: poolDir,
          startNumber: nextNumber,
          rotation: 'auto',
          fit: 'cover',
          focus: 'auto',
          enhance: true,
        });
        const byPath = new Map(downloaded.map((entry) => [path.resolve(entry.path), entry]));
        let processedOk = 0;
        for (const item of report.items) {
          if (!item.ok) continue;
          processedOk += 1;
          const entry = byPath.get(path.resolve(item.sourcePath));
          if (!entry || !item.style) continue;
          const sourceLong = Math.max(Number(item.source?.width) || 0, Number(item.source?.height) || 0);
          const sourceShort = Math.min(Number(item.source?.width) || 0, Number(item.source?.height) || 0);
          // Very small thumbnails/banners are not precise wallpaper candidates.
          if (sourceLong < 900 || sourceShort < 480) {
            await fs.rm(item.outputPath, { force: true }).catch(() => {});
            continue;
          }
          const id = entry.sha256.slice(0, 20);
          const row = entry.row;
          candidates.push({
            id,
            filename: item.outputName,
            title: (row.title || row.query || 'Recommended wallpaper').slice(0, 160),
            description: (row.description || '').slice(0, 220),
            sourceUrl: entry.finalUrl || row.sourceUrl,
            originalResultUrl: row.sourceUrl,
            pageUrl: row.pageUrl || '',
            sourceDomain: row.sourceDomain || 'unknown',
            pageTitle: (row.pageTitle || row.title || '').slice(0, 160),
            searchQuery: row.query,
            sha256: entry.sha256,
            originalWidth: item.source.width,
            originalHeight: item.source.height,
            targetWidth: item.targetWidth,
            targetHeight: item.targetHeight,
            outputBytes: item.outputBytes,
            style: item.style,
            createdAt: this.now().toISOString(),
          });
          if (candidates.length >= POOL_TARGET) break;
        }
        nextNumber += processedOk;
        this.setProgress({ phase: 'process', current: candidates.length, total: POOL_TARGET });
        for (const entry of downloaded) await fs.rm(entry.downloadedPath, { force: true }).catch(() => {});
        await this.log(`recommend candidates ${candidates.length}/${POOL_TARGET} (downloads=${downloadAttempts}, queue left=${queue.length - cursor})`);
      }
      if (candidates.length < POOL_TARGET) {
        throw new Error(`只获取并处理了 ${candidates.length}/${POOL_TARGET} 张合格候选（检索 ${queue.length} 条，尝试下载 ${downloadAttempts} 次），请检查网络后重试`);
      }
      // The pool directory contains exactly the 50 references we publish, no
      // unused over-fetched outputs from the final batch.
      const keepNames = new Set(candidates.map((candidate) => candidate.filename));
      for (const name of await fs.readdir(poolDir)) {
        if (!keepNames.has(name)) await fs.rm(path.join(poolDir, name), { recursive: true, force: true }).catch(() => {});
      }
      const scored = candidates.map((candidate) => {
        const scoredResult = scoreCandidate(candidate, analysis);
        return { ...candidate, score: scoredResult.score, styleSimilarity: scoredResult.styleSimilarity, semantic: scoredResult.semantic, reasons: scoredResult.reasons };
      });
      const initialOrder = rankCandidates(scored);
      const batchIds = initialOrder.slice(0, RECOMMEND_COUNT);
      const timestamp = this.now().toISOString();
      const state = {
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
        analysis,
        candidates: scored,
        order: initialOrder,
        currentBatch: batchIds,
        cursor: RECOMMEND_COUNT,
        cycle: 1,
        batchSerial: 1,
        stats: { searchResults: queue.length, downloadAttempts, durationSeconds: Math.round((Date.now() - startedAt.getTime()) / 100) / 10 },
      };
      await this.publishPool(poolDir, state);
      await this.log(`recommend built pool=${scored.length} aiUsed=${analysis.aiUsed} nextBatch=${batchIds.join(',')}`);
      return {
        ok: true,
        code: 'recommend.built',
        message: `已分析图库共性，处理并保存 50 张候选，展示 Top 10 精准推荐。`,
      };
    } finally {
      await fs.rm(buildDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async publishPool(newPoolDir, state) {
    await fs.mkdir(this.root, { recursive: true });
    const backup = path.join(this.root, `pool-old-${Date.now()}`);
    let movedOld = false;
    let installed = false;
    try {
      try {
        await fs.rename(this.poolDir, backup);
        movedOld = true;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      await fs.rename(newPoolDir, this.poolDir);
      installed = true;
      await this.writeAtomic(this.stateFile, JSON.stringify(state, null, 2) + '\n');
      if (movedOld) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    } catch (error) {
      if (installed) await fs.rm(this.poolDir, { recursive: true, force: true }).catch(() => {});
      if (movedOld) await fs.rename(backup, this.poolDir).catch(() => {});
      throw error;
    }
  }

  async refresh(images, options = {}) {
    if (this.building) throw Object.assign(new Error('推荐正在生成中，请稍候'), { code: 'error.recommend.busy' });
    const state = await this.readState();
    const valid = await this.validCandidates(state);
    if (!state || !state.analysis || valid.length < POOL_TARGET) {
      // Pool was lost or incomplete: replenish to the mandated 50 before serving.
      return this.build(images, options);
    }
    const validIds = new Set(valid.map((candidate) => candidate.id));
    let order = state.order.filter((id) => validIds.has(id));
    for (const candidate of valid) if (!order.includes(candidate.id)) order.push(candidate.id);
    let cursor = Number.isInteger(state.cursor) ? state.cursor : RECOMMEND_COUNT;
    let cycle = Number.isInteger(state.cycle) ? state.cycle : 1;
    let batchSerial = Number.isInteger(state.batchSerial) ? state.batchSerial : Math.max(1, cycle);
    if (cursor + RECOMMEND_COUNT > order.length) {
      cycle += 1;
      // New cycle explores the same persistent 50 in a fresh weighted-random order.
      const byId = new Map(valid.map((candidate) => [candidate.id, candidate]));
      // Sort by a noisy score so stronger matches stay likely but each cycle differs.
      order = [...valid]
        .map((candidate) => ({ id: candidate.id, key: candidate.score + this.random() * 0.24 }))
        .sort((a, b) => b.key - a.key)
        .map((entry) => entry.id);
      if (order.length > RECOMMEND_COUNT) {
        const first = order[0];
        order = shuffle(order, this.random);
        // Keep at least one of the strongest candidates in each refreshed set.
        const topId = [...valid].sort((a, b) => b.score - a.score)[0].id;
        const topIndex = order.indexOf(topId);
        if (topIndex > 0) [order[0], order[topIndex]] = [order[topIndex], order[0]];
      }
      cursor = 0;
    }
    const currentBatch = order.slice(cursor, cursor + RECOMMEND_COUNT);
    cursor += currentBatch.length;
    const updated = {
      ...state,
      order,
      currentBatch,
      cursor,
      cycle,
      updatedAt: this.now().toISOString(),
      batchSerial: batchSerial + 1,
    };
    await this.writeAtomic(this.stateFile, JSON.stringify(updated, null, 2) + '\n');
    await this.log(`recommend refreshed cycle=${cycle} cursor=${cursor} batch=${currentBatch.join(',')}`);
    return {
      ok: true,
      code: 'recommend.refreshed',
      message: '已从 50 张候选池刷新为下一组 10 张精准推荐。',
      recommendation: await this.status(images),
    };
  }
}
