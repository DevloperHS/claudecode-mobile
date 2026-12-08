import { SKILLS } from '../data/models.js';
import { ASSUMED_TOKENS, runCost } from './derive.js';

export { ASSUMED_TOKENS };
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

// Cost of one run at the fixed token assumption, or null when a price is unknown.
export const costPerRun = m => (m.pricePer1MIn == null || m.pricePer1MOut == null ? null : runCost(m.pricePer1MIn, m.pricePer1MOut));
// Skill value 0-1, or null when the model has no sourced value for it.
export const val = (m, s) => (s === 'open' ? (m.openWeights == null ? null : m.openWeights ? 1 : 0) : m.profile[s] ?? null);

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

// Weighted dot product normalised to 0-100. Skills with no sourced value (null) are skipped
// and the score is renormalised over the weights that remain.
export function score(model, weights) {
  let num = 0, den = 0;
  for (const s of DIMS) { const x = val(model, s); if (x === null) continue; const w = weights[s] || 0; num += w * x; den += w; }
  return den ? (num / den) * 100 : 0;
}

export function topSkill(weights) {
  return DIMS.reduce((a, b) => ((weights[b] || 0) > (weights[a] || 0) ? b : a));
}

export function rank(models, weights, budgetCap = Infinity) {
  const scored = models.map(m => ({ model: m, score: score(m, weights), cost: costPerRun(m) }))
    .filter(r => budgetCap === Infinity || (r.cost !== null && r.cost <= budgetCap))
    .sort((a, b) => b.score - a.score || (a.cost ?? Infinity) - (b.cost ?? Infinity));
  return scored.map(r => ({ ...r, badges: badges(r, scored, weights) }));
}

export function badges(r, ranked, weights) {
  const out = [];
  const cheaper = ranked.filter(o => o !== r && o.cost !== null && r.cost !== null && o.cost * 20 <= r.cost && o.score >= r.score - 2)
    .sort((a, b) => b.score - a.score)[0];
  if (cheaper) out.push({ kind: 'over', text: 'Overqualified: a small model scores within 2% at 1/20th the cost' });
  const maxW = Math.max(...DIMS.map(s => weights[s] || 0));
  const weak = DIMS.filter(s => s !== 'open' && maxW > 0 && (weights[s] || 0) >= 0.7 * maxW && val(r.model, s) !== null && val(r.model, s) < 0.5);
  if (weak.length) out.push({ kind: 'under', text: `Underqualified: weak at ${weak.join(', ')}` });
  return out;
}

const money = n => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`);
// Skills the model has no sourced value for, among those the task weights.
export const missingSkills = (model, weights) => DIMS.filter(s => (weights[s] || 0) > 0 && val(model, s) === null);
export function buildWhy(model, weights) {
  const s = topSkill(weights);
  const label = s === 'open' ? 'open weights' : s;
  const x = val(model, s);
  const need = x === null ? `Top need ${label}: n/a (no source)` : `Top need ${label}: ${Math.round(x * 100)}/100`;
  const c = costPerRun(model);
  const cost = c === null ? 'cost n/a' : `~${money(c)} per run`;
  const lat = model.latencyMs == null ? 'latency n/a' : `${model.latencyMs} ms latency`;
  return `${need}. ${cost}, ${lat}.`;
}
