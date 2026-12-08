// Deterministic derivation of 0-1 skill profiles from the sourced raw record (data/models.json).
// No numbers are invented here: every skill is a min-max normalisation, across the model set,
// of one sourced value. A skill with no sourced input for a model is null and is left out of scoring.
//
//  reasoning    <- LMArena text "hard_prompts" rating
//  coding       <- LMArena text "coding" rating
//  writing      <- LMArena text "creative_writing" rating
//  extraction   <- LMArena text "instruction_following" rating (PROXY: no extraction benchmark is sourced)
//  longContext  <- log10(OpenRouter context_length)
//  vision       <- 0 if "image" is not an input modality; else LMArena vision "overall" rating
//                  (null when the model accepts images but has no LMArena vision row)
//  speed        <- OpenRouter endpoint p50 throughput (tokens/s)
//  cost         <- 1 - normalised log10(cost per run), so the cheapest model is 1
//  toolUse      <- 1 if OpenRouter supported_parameters includes "tools", else 0
//  privacy      <- 1 if open weights (can be self-hosted), else 0 (PROXY: says nothing about provider policies)
export const SKILLS = ['reasoning', 'coding', 'writing', 'extraction', 'longContext', 'vision', 'speed', 'cost', 'toolUse', 'privacy'];
export const ASSUMED_TOKENS = { input: 2000, output: 800 };

export const PROFILE_BASIS = {
  reasoning: 'LMArena text hard_prompts rating, min-max across the listed models',
  coding: 'LMArena text coding rating, min-max across the listed models',
  writing: 'LMArena text creative_writing rating, min-max across the listed models',
  extraction: 'LMArena text instruction_following rating (proxy), min-max across the listed models',
  longContext: 'log10 of OpenRouter context window, min-max across the listed models',
  vision: '0 without image input, else LMArena vision overall rating, min-max across models with a rating',
  speed: 'OpenRouter p50 throughput in tokens/s, min-max across the listed models',
  cost: `inverse log10 of price for ${ASSUMED_TOKENS.input} input + ${ASSUMED_TOKENS.output} output tokens, min-max across the listed models`,
  toolUse: '1 if OpenRouter lists tools support, else 0',
  privacy: '1 if open weights (self-hostable), else 0 (proxy)',
};

const v = (m, k) => m.fields[k]?.value ?? null;
const rating = (m, k) => v(m, k)?.rating ?? null;
export const runCost = (inPrice, outPrice) => (inPrice * ASSUMED_TOKENS.input + outPrice * ASSUMED_TOKENS.output) / 1e6;

function normalise(raw) {
  const xs = Object.values(raw).filter(x => x !== null);
  const lo = Math.min(...xs), hi = Math.max(...xs);
  return Object.fromEntries(Object.entries(raw).map(([id, x]) => [id, x === null ? null : hi === lo ? 1 : (x - lo) / (hi - lo)]));
}

export function deriveModels(raw) {
  const by = fn => Object.fromEntries(raw.models.map(m => [m.id, fn(m)]));
  const runCostOf = m => (v(m, 'pricePer1MIn') === null || v(m, 'pricePer1MOut') === null ? null : runCost(v(m, 'pricePer1MIn'), v(m, 'pricePer1MOut')));
  const hasImage = m => (v(m, 'inputModalities') || []).includes('image');
  const p = {
    reasoning: normalise(by(m => rating(m, 'arena_hard_prompts'))),
    coding: normalise(by(m => rating(m, 'arena_coding'))),
    writing: normalise(by(m => rating(m, 'arena_creative_writing'))),
    extraction: normalise(by(m => rating(m, 'arena_instruction_following'))),
    longContext: normalise(by(m => (v(m, 'contextWindow') ? Math.log10(v(m, 'contextWindow')) : null))),
    // models without image input are fixed at 0 and kept out of the min-max range
    vision: normalise(by(m => (v(m, 'inputModalities') && hasImage(m) ? rating(m, 'arena_vision') : null))),
    speed: normalise(by(m => v(m, 'throughputTps'))),
    cost: Object.fromEntries(Object.entries(normalise(by(m => (runCostOf(m) > 0 ? Math.log10(runCostOf(m)) : null)))).map(([id, x]) => [id, x === null ? null : 1 - x])),
  };
  return raw.models.map(m => {
    const profile = { ...Object.fromEntries(Object.keys(p).map(s => [s, p[s][m.id]])) };
    if (v(m, 'inputModalities') && !hasImage(m)) profile.vision = 0;
    profile.toolUse = v(m, 'supportsTools') === null ? null : v(m, 'supportsTools') ? 1 : 0;
    profile.privacy = v(m, 'openWeights') === null ? null : v(m, 'openWeights') ? 1 : 0;
    return {
      id: m.id, name: m.name, vendor: m.vendor, openrouterUrl: m.openrouterUrl, lmarenaName: m.lmarenaName,
      profile: Object.fromEntries(SKILLS.map(s => [s, profile[s]])),
      pricePer1MIn: v(m, 'pricePer1MIn'), pricePer1MOut: v(m, 'pricePer1MOut'),
      contextWindow: v(m, 'contextWindow'), latencyMs: v(m, 'latencyMs'), throughputTps: v(m, 'throughputTps'),
      openWeights: v(m, 'openWeights'),
      retrievedAt: raw.retrievedAt,
      sources: [...new Set(Object.values(m.fields).map(f => f.source).filter(Boolean))],
    };
  });
}
