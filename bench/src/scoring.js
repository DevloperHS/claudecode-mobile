import { SKILLS } from '../data/models.js';

export const ASSUMED_TOKENS = { input: 2000, output: 800 };
export const CHIPS = [
  { id: 'cost', label: 'Cost', skills: ['cost'] },
  { id: 'speed', label: 'Speed', skills: ['speed'] },
  { id: 'quality', label: 'Quality', skills: ['reasoning', 'coding', 'writing', 'extraction'] },
  { id: 'context', label: 'Context size', skills: ['longContext'] },
  { id: 'vision', label: 'Vision', skills: ['vision'] },
  { id: 'open', label: 'Open weights', skills: ['open'] },
  { id: 'privacy', label: 'Privacy', skills: ['privacy'] },
  { id: 'tools', label: 'Tool use', skills: ['toolUse'] },
];
export const MIN_LEVEL = -2, MAX_LEVEL = 3;
const DIMS = [...SKILLS, 'open'];

export const costPerRun = m => (m.pricePer1MIn * ASSUMED_TOKENS.input + m.pricePer1MOut * ASSUMED_TOKENS.output) / 1e6;
const val = (m, s) => (s === 'open' ? (m.openWeights ? 1 : 0) : m.profile[s]);

// Apply chip levels (integers, each step is +/-0.5x) on top of task weights.
export function applyChips(weights, levels = {}) {
  const out = { open: 0, ...weights };
  for (const c of CHIPS) {
    const lvl = levels[c.id] || 0;
    if (!lvl) continue;
    for (const s of c.skills) out[s] = Math.max(0, (s === 'open' && !out[s] ? 0.5 : out[s]) * Math.max(0, 1 + 0.5 * lvl) + (s === 'open' && lvl > 0 ? 0.25 * lvl : 0));
  }
  return out;
}

// Weighted dot product normalised to 0-100.
export function score(model, weights) {
  let num = 0, den = 0;
  for (const s of DIMS) { const w = weights[s] || 0; num += w * val(model, s); den += w; }
  return den ? (num / den) * 100 : 0;
}

export function topSkill(weights) {
  return DIMS.reduce((a, b) => ((weights[b] || 0) > (weights[a] || 0) ? b : a));
}

export function rank(models, weights, budgetCap = Infinity) {
  const scored = models.map(m => ({ model: m, score: score(m, weights), cost: costPerRun(m) }))
    .filter(r => r.cost <= budgetCap)
    .sort((a, b) => b.score - a.score || a.cost - b.cost);
  return scored.map(r => ({ ...r, badges: badges(r, scored, weights) }));
}

export function badges(r, ranked, weights) {
  const out = [];
  const cheaper = ranked.filter(o => o !== r && o.cost * 20 <= r.cost && o.score >= r.score - 2)
    .sort((a, b) => b.score - a.score)[0];
  if (cheaper) out.push({ kind: 'over', text: 'Overqualified: a small model scores within 2% at 1/20th the cost' });
  const maxW = Math.max(...DIMS.map(s => weights[s] || 0));
  const weak = DIMS.filter(s => s !== 'open' && maxW > 0 && (weights[s] || 0) >= 0.7 * maxW && r.model.profile[s] < 0.5);
  if (weak.length) out.push({ kind: 'under', text: `Underqualified: weak at ${weak.join(', ')}` });
  return out;
}

const money = n => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`);
export function buildWhy(model, weights) {
  const s = topSkill(weights);
  const label = s === 'open' ? 'open weights' : s;
  const lvl = Math.round(val(model, s) * 100);
  return `Top need ${label}: ${lvl}/100. ~${money(costPerRun(model))} per run, ${model.latencyMs} ms latency (sample data).`;
}
