import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import rawModule from '../data/models.data.js';
import { MODELS } from '../data/models.js';
import { SKILLS, deriveModels } from '../src/derive.js';
import { analyzeTask } from '../src/analyzer.js';
import { rank, score, applyChips, costPerRun, buildWhy, badges, missingSkills } from '../src/scoring.js';
import { FIXTURES, RAW_FIXTURE } from './fixtures.js';

const w = o => ({ ...Object.fromEntries(SKILLS.map(s => [s, 0])), ...o });
const dense = FIXTURES.filter(m => m.id !== 'fx-sparse');

test('ranking is sorted by score descending', () => {
  const r = rank(FIXTURES, w({ reasoning: 1, coding: 1 }));
  assert.equal(r.length, FIXTURES.length);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].score >= r[i].score);
  assert.ok(r[0].score <= 100);
});

test('chip weights reorder results', () => {
  const base = w({ reasoning: 0.5, cost: 0.5 });
  const b = rank(dense, applyChips(base, { cost: 3 }))[0].model.id;
  const c = rank(dense, applyChips(base, { quality: 3, cost: -2 }))[0].model.id;
  assert.equal(b, 'fx-tiny');
  assert.equal(c, 'fx-big');
});

test('open weights chip favours open models', () => {
  assert.ok(rank(dense, applyChips(w({ reasoning: 0.5 }), { open: 3 }))[0].model.openWeights);
});

test('budget cap filters models, and drops models with unknown cost', () => {
  const cap = 0.001;
  const r = rank(FIXTURES, w({ reasoning: 1 }), cap);
  assert.deepEqual(r.map(x => x.model.id), ['fx-tiny']);
  assert.equal(rank(FIXTURES, w({ reasoning: 1 }), 0).length, 0);
  assert.ok(rank(FIXTURES, w({ reasoning: 1 })).some(x => x.model.id === 'fx-sparse'));
});

test('null skills are excluded and the score is renormalised over available weights', () => {
  const sparse = FIXTURES.find(m => m.id === 'fx-sparse');
  // coding is null, so only reasoning (0.6) counts: 100 * (1*0.6)/1
  assert.equal(score(sparse, w({ reasoning: 1, coding: 1 })), 60);
  assert.equal(score(sparse, w({ reasoning: 1, coding: 5, speed: 5 })), 60);
  // reasoning 0.6, extraction 0.6 -> 60 regardless of the extra null skill
  assert.ok(Math.abs(score(sparse, w({ reasoning: 1, extraction: 1, vision: 3 })) - 60) < 1e-9);
  // nothing available -> 0, never NaN
  assert.equal(score(sparse, w({ vision: 1 })), 0);
  assert.deepEqual(missingSkills(sparse, w({ reasoning: 1, coding: 1, vision: 1 })), ['coding', 'vision']);
});

test('null skills never trigger the underqualified badge; unknown cost never triggers overqualified', () => {
  const sparse = FIXTURES.find(m => m.id === 'fx-sparse');
  const r = rank([sparse], w({ coding: 1 }));
  assert.equal(r[0].badges.length, 0);
  assert.equal(costPerRun(sparse), null);
});

test('overqualified badge when a tiny model is close at 1/20th the cost', () => {
  const weights = w({ extraction: 1 });
  const r = rank(dense, weights);
  const flagged = r.filter(x => x.badges.some(b => b.kind === 'over'));
  for (const f of flagged) assert.ok(r.some(o => o.cost * 20 <= f.cost && o.score >= f.score - 2));
  const synthetic = [{ model: dense[0], score: 90, cost: 1 }, { model: dense[0], score: 89, cost: 0.04 }];
  assert.equal(badges(synthetic[0], synthetic, weights)[0].text, 'Overqualified: a small model scores within 2% at 1/20th the cost');
  assert.equal(badges(synthetic[1], synthetic, weights).length, 0);
});

test('underqualified badge when a key skill is weak', () => {
  const tiny = FIXTURES.find(m => m.id === 'fx-tiny');
  assert.ok(rank([tiny], w({ reasoning: 1 }))[0].badges.some(b => b.kind === 'under'));
});

test('buildWhy cites price, latency and top skill, and says n/a for unknowns', () => {
  const why = buildWhy(FIXTURES[0], w({ vision: 1 }));
  assert.match(why, /vision/); assert.match(why, /\$/); assert.match(why, /ms/);
  const na = buildWhy(FIXTURES.find(m => m.id === 'fx-sparse'), w({ vision: 1 }));
  assert.match(na, /vision: n\/a/); assert.match(na, /cost n\/a/); assert.match(na, /latency n\/a/);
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
  for (const m of FIXTURES) { const s = score(m, w({ reasoning: 1, cost: 1 })); assert.ok(s >= 0 && s <= 100); }
});

test('deriveModels: min-max skills, vision 0 without image input, null without a source', () => {
  const by = Object.fromEntries(deriveModels(RAW_FIXTURE).map(m => [m.id, m]));
  assert.equal(by.a.profile.reasoning, 0); assert.equal(by.b.profile.reasoning, 1);
  assert.equal(by.c.profile.reasoning, 0.5);
  assert.equal(by.a.profile.speed, 0); assert.equal(by.b.profile.speed, 1);
  assert.equal(by.a.profile.cost, 0); assert.equal(by.c.profile.cost, 1);
  assert.equal(by.a.profile.longContext, 0); assert.equal(by.b.profile.longContext, 1);
  assert.equal(by.c.profile.vision, 0);       // no image input
  assert.equal(by.a.profile.vision, 0);       // lowest vision rating among rated models
  assert.equal(by.b.profile.vision, 1);
  assert.equal(by.d.profile.vision, null);    // accepts images but no rating
  assert.equal(by.a.profile.toolUse, 1); assert.equal(by.b.profile.toolUse, 0);
  assert.equal(by.a.profile.privacy, 0); assert.equal(by.b.profile.privacy, 1);
  assert.equal(by.a.pricePer1MIn, 10);
});

// ---- real data integrity ----
const rawJson = JSON.parse(readFileSync(new URL('../data/models.json', import.meta.url), 'utf8'));
test('models.json integrity: every value has a source and date, every null has a reason', () => {
  assert.ok(rawJson.models.length >= 15);
  assert.ok(!Number.isNaN(Date.parse(rawJson.retrievedAt)));
  const ids = new Set();
  for (const m of rawJson.models) {
    assert.ok(!ids.has(m.id), `duplicate ${m.id}`); ids.add(m.id);
    assert.ok(m.name && m.openrouterUrl && m.lmarenaName, `${m.id} identity`);
    for (const k of ['pricePer1MIn', 'pricePer1MOut', 'contextWindow', 'inputModalities', 'supportsTools', 'openWeights', 'latencyMs', 'throughputTps', 'arena_hard_prompts', 'arena_coding', 'arena_creative_writing', 'arena_instruction_following', 'arena_vision']) {
      const f = m.fields[k];
      assert.ok(f, `${m.id}.${k} missing`);
      assert.ok(!Number.isNaN(Date.parse(f.retrievedAt)), `${m.id}.${k} retrievedAt`);
      if (f.value !== null) assert.match(f.source || '', /^https:\/\//, `${m.id}.${k} needs a source url`);
      else assert.ok(f.reason, `${m.id}.${k} is null without a reason`);
    }
    assert.ok(m.fields.pricePer1MIn.value !== null && m.fields.pricePer1MOut.value !== null, `${m.id} price`);
    assert.ok(m.fields.arena_hard_prompts.value || m.fields.arena_coding.value, `${m.id} has no arena rating at all`);
  }
});

test('models.data.js matches models.json and the app derives a profile for every model', () => {
  assert.deepEqual(rawModule, rawJson);
  assert.equal(MODELS.length, rawJson.models.length);
  for (const m of MODELS) {
    assert.deepEqual(Object.keys(m.profile), SKILLS);
    for (const s of SKILLS) assert.ok(m.profile[s] === null || (m.profile[s] >= 0 && m.profile[s] <= 1), `${m.id}.${s}`);
    assert.ok(m.sources.length > 0);
  }
});

test('real models rank without NaN and reflect task weights', () => {
  const r = rank(MODELS, w({ coding: 1 }));
  assert.equal(r.length, MODELS.length);
  assert.ok(r.every(x => Number.isFinite(x.score)));
  const cheap = rank(MODELS, applyChips(w({ coding: 0.2 }), { cost: 3 }))[0];
  const best = rank(MODELS, w({ coding: 1 }))[0];
  assert.ok(costPerRun(cheap.model) <= costPerRun(best.model));
});

test('no fixture or sample markers leak into shipped data', () => {
  const text = readFileSync(new URL('../data/models.json', import.meta.url), 'utf8') + readFileSync(new URL('../data/models.js', import.meta.url), 'utf8');
  assert.ok(!/TEST FIXTURE|example\.invalid|illustrative|fictional/i.test(text));
});
