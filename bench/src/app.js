import { MODELS, SKILLS } from '../data/models.js';
import { analyzeTask } from './analyzer.js';
import { CHIPS, MIN_LEVEL, MAX_LEVEL, applyChips, rank, buildWhy, costPerRun } from './scoring.js';

const $ = id => document.getElementById(id);
const maxCost = Math.max(...MODELS.map(costPerRun));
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
    li.innerHTML = '<div class="top"><strong></strong><span class="score"></span></div><div class="why"></div><div class="b"></div>';
    li.querySelector('strong').textContent = `${r.model.name} (${r.model.tier}, sample)`;
    li.querySelector('.score').textContent = `${Math.round(r.score)}`;
    li.querySelector('.why').textContent = buildWhy(r.model, weights);
    for (const bd of r.badges) { const s = document.createElement('span'); s.className = 'badge ' + bd.kind; s.textContent = bd.text; li.querySelector('.b').append(s); }
    ol.append(li);
  }
  for (const li of ol.children) { // FLIP
    const was = first.get(li.dataset.id); if (was === undefined) continue;
    const dy = was - li.getBoundingClientRect().top; if (!dy) continue;
    li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 350, easing: 'ease' });
  }
}

$('task').addEventListener('input', e => { role = analyzeTask(e.target.value); renderRole(); renderCards(); });
$('cap').addEventListener('input', renderCards);
renderRole(); renderChips(); renderCards();
