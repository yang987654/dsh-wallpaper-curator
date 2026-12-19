import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RecommendationEngine, meanStyle, rankCandidates, scoreCandidate, styleTagsFor } from '../recommend.js';

function style(overrides = {}) {
  return {
    brightness: 0.55, saturation: 0.4, colorfulness: 0.45, warmth: 0.6, contrast: 0.5,
    edgeDensity: 0.45, sharpness: 0.5, labA: 0.5, labB: 0.55, hueSin: 0.2, hueCos: 0.7,
    styleTags: ['balanced', 'natural', 'warm', 'moderate', 'textured', 'balanced-focus'],
    ...overrides,
  };
}

const analysis = {
  style: style(),
  keywords: ['anime', 'landscape', 'fantasy'],
  themes: ['anime illustration'],
};

test('visual commonality averages and tags stay in normalized ranges', () => {
  const mean = meanStyle([style(), style({ brightness: 0.3, saturation: 0.2 })]);
  assert.equal(mean.brightness, 0.425);
  assert.equal(mean.saturation, 0.3);
  const tags = styleTagsFor(mean);
  assert.equal(tags.length, 6);
  assert.ok(tags.includes('warm'));
  assert.ok(tags.includes('natural'));
});

test('semantic theme match boosts a same-style wallpaper over an unrelated one', () => {
  const anime = scoreCandidate({ title: 'Anime landscape wallpapers', description: '', pageUrl: 'https://wallpaperaccess.com/anime-landscape', style: style() }, analysis);
  const unrelated = scoreCandidate({ title: 'Celebrity news gallery', description: 'photos', pageUrl: 'https://news.example/gallery', style: style() }, analysis);
  assert.ok(anime.semantic > unrelated.semantic);
  assert.ok(anime.score > unrelated.score);
  assert.ok(anime.reasons.includes('theme'));
  assert.ok(unrelated.reasons.includes('style') || unrelated.reasons.includes('palette'));
  assert.ok(anime.score <= 1 && anime.score >= 0);
});

test('ranking keeps high scores but spreads many results from one domain', () => {
  const candidates = [
    { id: 'a', sourceDomain: 'same.example', score: 0.99 },
    { id: 'b', sourceDomain: 'same.example', score: 0.97 },
    { id: 'c', sourceDomain: 'same.example', score: 0.95 },
    { id: 'd', sourceDomain: 'same.example', score: 0.93 },
    { id: 'e', sourceDomain: 'other.example', score: 0.90 },
  ];
  const order = rankCandidates(candidates);
  assert.equal(order[0], 'a');
  assert.equal(order.length, 5);
  assert.ok(order.indexOf('e') < order.indexOf('d'), 'diverse domain should avoid being buried behind four same-domain items');
  assert.deepEqual([...order].sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('last-run diagnostics persist failures for a reopened/restarted window', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaper-recommend-test-'));
  try {
    const engine = new RecommendationEngine({ dataDir: root, pipeline: {} });
    assert.equal(await engine.readLastRun(), null);
    await engine.recordLastRun({ ok: false, error: 'network unavailable', code: 'error.recommend.failed' });
    const reloaded = new RecommendationEngine({ dataDir: root, pipeline: {} });
    const last = await reloaded.readLastRun();
    assert.equal(last.ok, false);
    assert.equal(last.error, 'network unavailable');
    assert.equal(last.code, 'error.recommend.failed');
    assert.ok(last.finishedAt);
    await reloaded.recordLastRun({ ok: true });
    const success = await reloaded.readLastRun();
    assert.equal(success.ok, true);
    assert.equal(success.error, null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
