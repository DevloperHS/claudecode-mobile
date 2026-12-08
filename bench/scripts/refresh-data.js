// Fetches real model data and writes data/models.json (raw, sourced record)
// and data/models.data.js (same JSON as an ES module so the static app and
// node --test can both import it without JSON import attributes).
//
// Sources (public, no auth):
//  - OpenRouter model list:      https://openrouter.ai/api/v1/models
//  - OpenRouter model page:      https://openrouter.ai/{id}
//    The public API's endpoints list returns null latency/throughput without an API key,
//    so per-endpoint live stats (p50 latency in ms to first token, p50 throughput in tokens/s,
//    request counts, 30 minute window) are read from the data embedded in the model page.
//  - LMArena leaderboard dataset: https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset
//    (read through https://datasets-server.huggingface.co/rows, configs text and vision, split latest)
//
// The set of models and the LMArena-to-OpenRouter pairing live in data/mapping.json.
// Every value written carries its source URL and retrieval time. A value that
// cannot be sourced is written as null with a reason. Nothing is estimated.
// Run: node scripts/refresh-data.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const retrievedAt = new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url) {
  for (let i = 0; i < 8; i++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    if (r.status !== 429) throw new Error(`HTTP ${r.status} for ${url}`);
    await sleep(5000 * (i + 1));
  }
  throw new Error(`rate limited: ${url}`);
}

const ARENA_VIEW = 'https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset';
async function loadArena(config) {
  const rows = [];
  for (let o = 0; ; o += 100) {
    const d = await getJson(`https://datasets-server.huggingface.co/rows?dataset=lmarena-ai/leaderboard-dataset&config=${config}&split=latest&offset=${o}&length=100`);
    rows.push(...d.rows.map(r => r.row));
    if (o + 100 >= d.num_rows_total) return rows;
    await sleep(400);
  }
}

async function getText(url) {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(url);
    if (r.ok) return r.text();
    if (r.status !== 429) throw new Error(`HTTP ${r.status} for ${url}`);
    await sleep(5000 * (i + 1));
  }
  throw new Error(`rate limited: ${url}`);
}

// Per-endpoint "stats" objects embedded in the OpenRouter model page (escaped JSON in the page payload).
// Only endpoints whose model slug equals the requested id are kept.
function parseEndpointStats(html, id) {
  const h = html.replace(/\\"/g, '"');
  const out = [], seen = new Set();
  for (const m of h.matchAll(/"stats":\{"endpoint_id":"([^"]+)"[^{}]*\}/g)) {
    if (seen.has(m[1])) continue;
    const slug = [...h.slice(Math.max(0, m.index - 12000), m.index).matchAll(/"model":\{"slug":"([^"]+)"/g)].pop()?.[1];
    if (slug !== id) continue;
    seen.add(m[1]);
    out.push(JSON.parse(`{${m[0]}}`).stats);
  }
  if (!out.length) throw new Error(`no endpoint stats found on page for ${id}`);
  return out;
}

// pairs: [[value, weight], ...]. Smallest value whose cumulative weight reaches half the total.
function weightedMedian(pairs) {
  const s = pairs.filter(([, w]) => w > 0).sort((a, b) => a[0] - b[0]);
  const half = s.reduce((t, [, w]) => t + w, 0) / 2;
  let c = 0;
  for (const [v, w] of s) { c += w; if (c >= half) return v; }
}
const ok = (value, source) => ({ value, source, retrievedAt });
const missing = (reason, source) => ({ value: null, source: source || null, retrievedAt, reason });

// Arena categories used for the skill profile, and the config each is read from.
export const ARENA_FIELDS = {
  arena_hard_prompts: ['text', 'hard_prompts'],
  arena_coding: ['text', 'coding'],
  arena_creative_writing: ['text', 'creative_writing'],
  arena_instruction_following: ['text', 'instruction_following'],
  arena_vision: ['vision', 'overall'],
};

async function main() {
  const mapping = JSON.parse(fs.readFileSync(path.join(dataDir, 'mapping.json'), 'utf8'));
  const orList = (await getJson('https://openrouter.ai/api/v1/models')).data;
  const arena = { text: await loadArena('text'), vision: await loadArena('vision') };
  console.log(`OpenRouter models: ${orList.length}, arena text rows: ${arena.text.length}, vision rows: ${arena.vision.length}`);

  const models = [];
  for (const { openrouterId, lmarenaName, note } of mapping.models) {
    const or = orList.find(m => m.id === openrouterId);
    if (!or) throw new Error(`not on OpenRouter: ${openrouterId}`);
    const orUrl = `https://openrouter.ai/${openrouterId}`;
    const apiUrl = 'https://openrouter.ai/api/v1/models';
    const f = {};
    const price = (s, k) => (s !== undefined && Number(s) >= 0 ? ok(Number((Number(s) * 1e6).toPrecision(6)), apiUrl) : missing(`OpenRouter reports no valid ${k} price`, apiUrl));
    f.pricePer1MIn = price(or.pricing?.prompt, 'prompt');
    f.pricePer1MOut = price(or.pricing?.completion, 'completion');
    f.contextWindow = or.context_length ? ok(or.context_length, apiUrl) : missing('no context_length', apiUrl);
    f.inputModalities = or.architecture?.input_modalities ? ok(or.architecture.input_modalities, apiUrl) : missing('no architecture.input_modalities', apiUrl);
    f.supportsTools = Array.isArray(or.supported_parameters) ? ok(or.supported_parameters.includes('tools'), apiUrl) : missing('no supported_parameters', apiUrl);
    f.openWeights = typeof or.is_open_weight === 'boolean' ? ok(or.is_open_weight, apiUrl) : missing('no is_open_weight', apiUrl);
    f.huggingFaceId = or.hugging_face_id ? ok(or.hugging_face_id, apiUrl) : missing('OpenRouter lists no hugging_face_id', apiUrl);

    await sleep(500);
    const stats = parseEndpointStats(await getText(orUrl), openrouterId);
    const lat = stats.filter(e => e.p50_latency > 0).map(e => [e.p50_latency, e.latency_request_count]);
    const thr = stats.filter(e => e.p50_throughput > 0).map(e => [e.p50_throughput, e.throughput_request_count]);
    f.latencyMs = lat.length ? ok(Math.round(weightedMedian(lat)), orUrl) : missing(`OpenRouter page shows no p50 latency for any of ${stats.length} endpoints`, orUrl);
    f.throughputTps = thr.length ? ok(Number(weightedMedian(thr).toFixed(1)), orUrl) : missing(`OpenRouter page shows no p50 throughput for any of ${stats.length} endpoints`, orUrl);
    if (lat.length) f.latencyMs.detail = `request-weighted median of per-endpoint p50 time to first token over ${lat.length} of ${stats.length} endpoints, last ${stats[0].window_minutes} minutes`;
    if (thr.length) f.throughputTps.detail = `request-weighted median of per-endpoint p50 throughput (tokens/s) over ${thr.length} of ${stats.length} endpoints, last ${stats[0].throughput_window_minutes} minutes`;

    for (const [field, [config, category]] of Object.entries(ARENA_FIELDS)) {
      const hits = arena[config].filter(r => r.model_name === lmarenaName && r.category === category);
      if (hits.length > 1) throw new Error(`duplicate arena rows: ${lmarenaName} ${category}`);
      const src = `${ARENA_VIEW}/viewer/${config}/latest`;
      f[field] = hits.length
        ? ok({ rating: Number(hits[0].rating.toFixed(1)), rank: hits[0].rank, voteCount: hits[0].vote_count, publishDate: hits[0].leaderboard_publish_date, arenaModelName: lmarenaName }, src)
        : missing(`LMArena ${config}/${category} has no row for "${lmarenaName}"`, src);
    }
    models.push({ id: openrouterId, name: or.name.replace(/^[^:]+:\s*/, ''), vendor: or.name.includes(':') ? or.name.split(':')[0] : null, openrouterUrl: orUrl, lmarenaName, mappingNote: note || null, fields: f });
    console.log('ok', openrouterId);
  }

  const out = {
    retrievedAt,
    sources: {
      openrouter: 'https://openrouter.ai/api/v1/models',
      openrouterEndpoints: 'https://openrouter.ai/api/v1/models/{id}/endpoints',
      lmarena: ARENA_VIEW,
    },
    models,
  };
  const json = JSON.stringify(out, null, 2) + '\n';
  fs.writeFileSync(path.join(dataDir, 'models.json'), json);
  fs.writeFileSync(path.join(dataDir, 'models.data.js'), `// Generated by scripts/refresh-data.js. Do not edit by hand.\nexport default ${json.trimEnd()};\n`);
  console.log(`wrote ${models.length} models, retrievedAt ${retrievedAt}`);
}

main().catch(e => { console.error(e); process.exit(1); });
