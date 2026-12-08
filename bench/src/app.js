import { MODELS, SKILLS, DATA_NOTE, SOURCES, RETRIEVED_AT } from '../data/models.js';
import { PROFILE_BASIS } from './derive.js';
import { analyzeTask } from './analyzer.js';
import { CHIPS, MIN_LEVEL, MAX_LEVEL, applyChips, rank, buildWhy, costPerRun, missingSkills, val, ASSUMED_TOKENS } from './scoring.js';

const $ = id => document.getElementById(id);
const maxCost = Math.max(...MODELS.map(costPerRun).filter(c => c !== null));
const levels = {};
let role = analyzeTask('');
const prevTops = new Map();

function renderRole() {
  $('role').innerHTML = `<h2></h2><div class="desc"></div><div class="bars">${SKILLS.map(s =>
    `<div>${s}<div class="bar"><i style="width:${Math.round(role.weights[s] * 100)}%"></i></div></div>`).join('')}</div>`;
  $('role').querySelector('h2').textContent = 'Role: ' + role.title;
  $('role').querySelector('.desc').textContent = role.description;
}

function renderChips() {
  $('chips').innerHTML = '';
  for (const c of CHIPS) {
    const l = levels[c.id] || 0;
    const b = document.createElement('button');
    b.className = 'chip' + (l > 0 ? ' up' : l < 0 ? ' down' : '');
    b.textContent = `${c.label} ${l > 0 ? '+' + l : l < 0 ? l : ''}`.trim();
    const bump = d => { levels[c.id] = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, (levels[c.id] || 0) + d)); renderChips(); renderCards(); };
    let timer, long = false;
    b.addEventListener('pointerdown', e => { long = false; if (e.pointerType === 'touch') timer = setTimeout(() => { long = true; bump(-1); }, 500); });
    b.addEventListener('pointerup', () => clearTimeout(timer));
    b.addEventListener('pointercancel', () => clearTimeout(timer));
    b.addEventListener('click', e => { if (long) return; bump(e.shiftKey ? -1 : 1); });
    b.addEventListener('contextmenu', e => { e.preventDefault(); if (!long) bump(-1); });
    $('chips').append(b);
  }
}

function renderCards() {
  const cap = ($('cap').value / 100) * maxCost;
  $('capOut').textContent = $('cap').value === '100' ? 'no cap' : `$${cap.toFixed(4)}`;
  const weights = applyChips(role.weights, levels);
  const ranked = rank(MODELS, weights, $('cap').value === '100' ? Infinity : cap);
  const ol = $('cards');
  const first = new Map([...ol.children].map(li => [li.dataset.id, li.getBoundingClientRect().top]));
  ol.innerHTML = '';
  if (!ranked.length) ol.innerHTML = '<li class="empty">No models fit under this budget cap.</li>';
  for (const r of ranked) {
    const li = document.createElement('li');
    li.className = 'card'; li.dataset.id = r.model.id;
    li.innerHTML = '<div class="top"><strong></strong><span class="score"></span></div><div class="why"></div><div class="src"></div><div class="b"></div>';
    li.querySelector('strong').textContent = r.model.name + (r.model.openWeights ? ' (open weights)' : '');
    li.querySelector('strong').title = r.model.vendor ? `Vendor: ${r.model.vendor}` : '';
    li.querySelector('.score').textContent = `${Math.round(r.score)}`;
    li.querySelector('.why').textContent = buildWhy(r.model, weights);
    const miss = missingSkills(r.model, weights);
    const src = li.querySelector('.src');
    src.append(`Data from ${r.model.retrievedAt.slice(0, 10)}: `);
    for (const [label, url] of [['OpenRouter', r.model.openrouterUrl], ['LMArena', SOURCES.lmarena]]) {
      const a = document.createElement('a'); a.href = url; a.textContent = label; a.target = '_blank'; a.rel = 'noopener';
      a.title = label === 'LMArena' ? `Rated as "${r.model.lmarenaName}"` : r.model.sources.join('\n');
      src.append(a, ' ');
    }
    if (miss.length) { const n = document.createElement('span'); n.className = 'na'; n.textContent = `n/a (no source, left out of score): ${miss.join(', ')}`; src.append(n); }
    li.title = SKILLS.map(k => `${k}: ${val(r.model, k) === null ? 'n/a' : Math.round(val(r.model, k) * 100)}  (${PROFILE_BASIS[k]})`).join('\n');
    for (const bd of r.badges) { const s = document.createElement('span'); s.className = 'badge ' + bd.kind; s.textContent = bd.text; li.querySelector('.b').append(s); }
    ol.append(li);
  }
  for (const li of ol.children) { // FLIP
    const was = first.get(li.dataset.id); if (was === undefined) continue;
    const dy = was - li.getBoundingClientRect().top; if (!dy) continue;
    li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 350, easing: 'ease' });
  }
}

$('provenance').textContent = `${DATA_NOTE} Per-run cost assumes ${ASSUMED_TOKENS.input} input and ${ASSUMED_TOKENS.output} output tokens. Skill scores (0-100) are min-max normalised across the models shown; speed is OpenRouter p50 throughput, extraction is proxied by LMArena instruction following, privacy by open weights. "n/a" means no source exists, so that skill is ignored for the model.`;
$('task').addEventListener('input', e => { role = analyzeTask(e.target.value); renderRole(); renderCards(); });
$('cap').addEventListener('input', renderCards);
renderRole(); renderChips(); renderCards();
