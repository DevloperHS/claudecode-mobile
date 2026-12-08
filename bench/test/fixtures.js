// TEST FIXTURES ONLY. Synthetic objects used to exercise the code. Never imported by the app,
// and none of these values describe a real model.
import { SKILLS } from '../src/derive.js';

const f = (id, p, pricePer1MIn, pricePer1MOut, latencyMs, openWeights) => ({
  id, name: `TEST FIXTURE ${id}`, vendor: null,
  profile: Object.fromEntries(SKILLS.map((s, i) => [s, p[i]])),
  pricePer1MIn, pricePer1MOut, contextWindow: 1000, latencyMs, throughputTps: null, openWeights,
});
//             reas coding writ extr long vis  speed cost tool priv
export const FIXTURES = [
  f('fx-big',   [0.95, 0.90, 0.90, 0.90, 0.80, 0.90, 0.30, 0.10, 1, 0], 15, 60, 2400, false),
  f('fx-mid',   [0.80, 0.80, 0.80, 0.80, 0.70, 0.60, 0.60, 0.50, 1, 0], 3, 12, 900, false),
  f('fx-tiny',  [0.40, 0.40, 0.40, 0.70, 0.30, 0.00, 0.95, 0.98, 1, 0], 0.1, 0.4, 100, false),
  f('fx-open',  [0.70, 0.70, 0.70, 0.70, 0.50, 0.00, 0.50, 0.70, 0, 1], 0.9, 0.9, 1300, true),
  // skills with no source are null, price and latency unknown
  f('fx-sparse', [0.60, null, null, 0.60, null, null, null, null, null, null], null, null, null, null),
];

// Raw-record fixture in the shape of data/models.json.
const fld = value => ({ value, source: 'https://example.invalid/fixture', retrievedAt: '2000-01-01T00:00:00.000Z' });
const arena = rating => fld({ rating, rank: 1, voteCount: 1, publishDate: '2000-01-01' });
const raw = (id, o) => ({
  id, name: id, vendor: null, openrouterUrl: 'https://example.invalid/' + id, lmarenaName: id, mappingNote: null,
  fields: {
    pricePer1MIn: fld(o.pin), pricePer1MOut: fld(o.pout), contextWindow: fld(o.ctx),
    inputModalities: fld(o.img ? ['text', 'image'] : ['text']), supportsTools: fld(o.tools), openWeights: fld(o.open),
    throughputTps: fld(o.tps),
    arena_hard_prompts: arena(o.r), arena_coding: arena(o.r), arena_creative_writing: arena(o.r), arena_instruction_following: arena(o.r),
    arena_vision: o.v == null ? { value: null, source: null, retrievedAt: 'x', reason: 'none' } : arena(o.v),
  },
});
export const RAW_FIXTURE = {
  retrievedAt: '2000-01-01T00:00:00.000Z', sources: {},
  models: [
    raw('a', { pin: 10, pout: 10, ctx: 1000, img: true, tools: true, open: false, tps: 10, r: 1000, v: 1000 }),
    raw('b', { pin: 1, pout: 1, ctx: 100000, img: true, tools: false, open: true, tps: 110, r: 1100, v: 1200 }),
    raw('c', { pin: 0.1, pout: 0.1, ctx: 10000, img: false, tools: true, open: true, tps: 60, r: 1050, v: null }),
    raw('d', { pin: 1, pout: 1, ctx: 10000, img: true, tools: true, open: false, tps: 60, r: 1050, v: null }),
  ],
};
