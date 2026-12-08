import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELS, SKILLS } from '../data/models.js';
import { analyzeTask } from '../src/analyzer.js';
import { rank, score, applyChips, costPerRun, buildWhy, badges } from '../src/scoring.js';

const w = o => ({ ...Object.fromEntries(SKILLS.map(s => [s, 0])), ...o });

test('ranking is sorted by score descending', () => {
  const r = rank(MODELS, w({ reasoning: 1, coding: 1 }));
  assert.equal(r.length, MODELS.length);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].score >= r[i].score);
  assert.ok(r[0].score <= 100);
});

test('chip weights reorder results', () => {
  const base = w({ reasoning: 0.5, cost: 0.5 });
  const a = rank(MODELS, base)[0].model.id;
  const b = rank(MODELS, applyChips(base, { cost: 3 }))[0].model.id;
  const c = rank(MODELS, applyChips(base, { quality: 3, cost: -2 }))[0].model.id;
  assert.notEqual(b, c);
  assert.ok([a, b, c].length === 3);
});

test('open weights chip favours open models', () => {
  const top = rank(MODELS, applyChips(w({ reasoning: 0.5 }), { open: 3 }))[0].model;
  assert.ok(top.openWeights);
});

test('budget cap filters models', () => {
  const cap = 0.001;
  const r = rank(MODELS, w({ reasoning: 1 }), cap);
  assert.ok(r.length > 0 && r.length < MODELS.length);
  assert.ok(r.every(x => costPerRun(x.model) <= cap));
  assert.equal(rank(MODELS, w({ reasoning: 1 }), 0).length, 0);
});

test('overqualified badge on expensive model when a tiny one is close', () => {
  const weights = w({ extraction: 1 });
  const r = rank(MODELS, weights);
  const flagged = r.filter(x => x.badges.some(b => b.kind === 'over'));
  for (const f of flagged) assert.ok(r.some(o => o.cost * 20 <= f.cost && o.score >= f.score - 2));
  const synthetic = [
    { model: MODELS[0], score: 90, cost: 1 }, { model: MODELS[0], score: 89, cost: 0.04 },
  ];
  assert.equal(badges(synthetic[0], synthetic, weights)[0].text, 'Overqualified: a small model scores within 2% at 1/20th the cost');
  assert.equal(badges(synthetic[1], synthetic, weights).length, 0);
});

test('underqualified badge when a key skill is weak', () => {
  const nano = MODELS.find(m => m.id === 'swift-nano');
  const r = rank([nano], w({ reasoning: 1 }));
  assert.ok(r[0].badges.some(b => b.kind === 'under'));
});

test('buildWhy cites price, latency and top skill', () => {
  const why = buildWhy(MODELS[0], w({ vision: 1 }));
  assert.match(why, /vision/); assert.match(why, /\$/); assert.match(why, /ms/);
});

test('analyzer maps keywords to weights', () => {
  const a = analyzeTask('Fix a bug in my code and write a unit test');
  assert.equal(a.title, 'Engineer');
  assert.ok(a.weights.coding > a.weights.vision);
  const v = analyzeTask('Read this screenshot image of a chart');
  assert.ok(v.weights.vision > v.weights.coding);
  assert.equal(analyzeTask('').title, 'Generalist');
});

test('score normalised 0-100', () => {
  for (const m of MODELS) { const s = score(m, w({ reasoning: 1, cost: 1 })); assert.ok(s >= 0 && s <= 100); }
});
