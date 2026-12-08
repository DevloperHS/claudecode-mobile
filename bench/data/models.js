// ILLUSTRATIVE SAMPLE DATA. Fictional model names and made-up numbers.
// Not real measurements. See scripts/refresh-data.js for how to replace it.
export const SKILLS = ['reasoning','coding','writing','extraction','longContext','vision','speed','cost','toolUse','privacy'];
export const DATA_NOTE = 'Sample data: fictional models, invented numbers. Not real benchmarks or prices.';
const m = (id, name, tier, p, pricePer1MIn, pricePer1MOut, contextWindow, latencyMs, openWeights) => ({
  id, name, tier, profile: Object.fromEntries(SKILLS.map((s, i) => [s, p[i]])),
  pricePer1MIn, pricePer1MOut, contextWindow, latencyMs, openWeights, source: 'sample (illustrative)',
});
//        reas  code  writ  extr  long  vis   speed cost  tool  priv
export const MODELS = [
  m('apex-xl','Apex XL','frontier',[0.95,0.93,0.92,0.90,0.85,0.88,0.30,0.10,0.92,0.20],15,60,200000,2400,false),
  m('apex-lite','Apex Lite','mid',[0.82,0.80,0.84,0.84,0.80,0.70,0.65,0.45,0.82,0.20],3,12,200000,900,false),
  m('apex-mini','Apex Mini','small',[0.62,0.60,0.66,0.74,0.55,0.40,0.92,0.93,0.65,0.20],0.2,0.8,128000,250,false),
  m('quill-pro','Quill Pro','mid',[0.78,0.65,0.94,0.80,0.75,0.30,0.60,0.50,0.70,0.20],2.5,10,128000,1000,false),
  m('lens-v','Lens V','mid',[0.76,0.62,0.74,0.82,0.65,0.95,0.55,0.48,0.72,0.20],3,12,128000,1100,false),
  m('stack-coder','Stack Coder','mid',[0.80,0.94,0.60,0.72,0.70,0.10,0.62,0.55,0.88,0.20],2,8,128000,850,false),
  m('longview','Longview','mid',[0.72,0.60,0.72,0.86,0.99,0.40,0.45,0.40,0.66,0.20],4,16,1000000,1800,false),
  m('open-ridge-70','Open Ridge 70B','open',[0.74,0.72,0.72,0.76,0.60,0.20,0.50,0.70,0.68,0.95],0.9,0.9,64000,1300,true),
  m('open-pebble-8','Open Pebble 8B','open',[0.50,0.48,0.54,0.64,0.40,0.10,0.88,0.97,0.50,0.98],0.05,0.05,32000,300,true),
  m('swift-nano','Swift Nano','small',[0.48,0.45,0.52,0.66,0.35,0.15,0.98,0.98,0.55,0.25],0.1,0.4,64000,120,false),
];
