import { SKILLS } from '../data/models.js';

const RULES = {
  reasoning: ['reason','analy','plan','strategy','math','prove','logic','decide','compare','diagnos'],
  coding: ['code','bug','function','refactor','script','api','sql','program','debug','test','regex'],
  writing: ['write','draft','email','blog','essay','story','rewrite','tone','copy','edit','summar'],
  extraction: ['extract','parse','classify','tag','label','pull out','structured','json','invoice','form','fields'],
  longContext: ['long','document','pdf','book','transcript','codebase','contract','report','entire','hundreds of pages'],
  vision: ['image','photo','screenshot','picture','diagram','chart','scan','ocr','video'],
  speed: ['fast','quick','real-time','realtime','instant','latency','live','chat','autocomplete'],
  cost: ['cheap','budget','bulk','thousands','millions','batch','cost','low-cost','every day'],
  toolUse: ['tool','agent','function call','browse','search','automate','workflow','integrat'],
  privacy: ['private','confidential','sensitive','on-prem','medical','patient','secret','gdpr','hipaa','offline','local'],
};
const TITLES = { reasoning:'Analyst', coding:'Engineer', writing:'Writer', extraction:'Data Clerk', longContext:'Archivist', vision:'Visual Inspector', speed:'Sprinter', cost:'Budget Hand', toolUse:'Operator', privacy:'Vault Keeper' };

export function analyzeTask(text = '') {
  const t = String(text).toLowerCase();
  const raw = Object.fromEntries(SKILLS.map(s => [s, RULES[s].reduce((n, k) => n + (t.includes(k) ? 1 : 0), 0)]));
  const max = Math.max(...Object.values(raw));
  if (max === 0) {
    const weights = Object.fromEntries(SKILLS.map(s => [s, 0.3]));
    return { title: 'Generalist', description: t.trim() ? 'No strong signals found, so all skills get a modest equal weight.' : 'Describe a task to cast for.', weights };
  }
  const weights = Object.fromEntries(SKILLS.map(s => [s, raw[s] ? 0.4 + 0.6 * raw[s] / max : 0.1]));
  const top = SKILLS.filter(s => raw[s]).sort((a, b) => raw[b] - raw[a]).slice(0, 3);
  return { title: TITLES[top[0]], description: `Needs: ${top.join(', ')}.`, weights };
}
