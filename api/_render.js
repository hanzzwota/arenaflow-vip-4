// Render overlay di server, memakai kode draw() yang sama dengan index.html.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
 
let engine;
function load() {
  if (engine) return engine;
  const src = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const cut = (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error('Template render overlay tidak ditemukan: ' + from);
    return src.slice(a, b);
  };
  const code = [
    cut('const E={', '\nlet S={'),
    cut('function rankInfo(', '\nif(S.rid==null'),
    cut('function draw(){', "\n$('tier').value=S.t;") + '\n}',
    // Tampilan tambahan: warna, sudut bingkai, emblem, badge WIN STREAK.
    'function decorate(st){' + cut("const u=S.u,o=$('ov');", "\n['auto','m','h','s']") + '}',
    cut('const displayValue=', '\nconst row=')
  ].join('\n');
  const context = { S: null, node: null };
  vm.createContext(context);
  vm.runInContext('const $=()=>node;const extra=()=>{};const document={createElement:()=>({set innerHTML(v){this.h=v},get innerHTML(){return this.h}})};\n' + code + '\nthis.draw=draw;this.decorate=decorate;this.setRank=setRank;this.adjustRank=adjustRank;this.rankFromAccount=rankFromAccount;', context);
  return (engine = context);
}
 
// Terapkan data akun + hasil match baru ke state, lalu hasilkan HTML overlay.
function renderOverlay(state, account, results = []) {
  const e = load();
  const S = JSON.parse(JSON.stringify(state));
  e.S = S;
  S.u = { auto: 1, c: '#8b5cf6', e: 25, r: 2.5, m: 1, h: 1, s: 1, ...S.u };
  const vars = {}, img = {}, classes = new Set(), extras = [];
  const style = { setProperty: (k, v) => { vars[k] = v; } };
  e.node = {
    style, innerHTML: '',
    set className(v) { classes.clear(); String(v).split(' ').filter(Boolean).forEach(c => classes.add(c)); },
    classList: { toggle: (c, on) => { on ? classes.add(c) : classes.delete(c); } },
    querySelector: () => ({ style: img }),
    append: node => extras.push(`<div class="${node.className}">${node.innerHTML}</div>`)
  };
  if (S.rid == null) e.setRank(136);
  const a = account || {};
  const hasStars = a.stars !== undefined || a.points !== undefined;
  const rid = hasStars ? e.rankFromAccount({ rank_name: a.rank, division: a.division, stars: a.stars, points: a.points }) : null;
  for (const result of results) {
    S.m = [...S.m, result];
    if (rid === null) e.adjustRank(result === 'W' ? 1 : -1);
  }
  // Terapkan rank provider hanya saat nilainya berubah, supaya koreksi manual tidak tertimpa.
  if (rid !== null && rid !== S.prid) { e.setRank(rid); S.prid = rid; }
  e.draw();
  let k = 0;
  while (k < S.m.length && S.m[S.m.length - 1 - k] === S.m[S.m.length - 1]) k++;
  const ss = S.sessionStats;
  const auto = ss && ss.streak_type && !(ss.manual_results || []).length;
  e.decorate(auto ? (ss.streak_type === 'W' ? 'WS ' : 'LS ') + (Number(ss.streak_count) || 0)
    : S.m.length ? (S.m[S.m.length - 1] === 'W' ? 'WS ' : 'LS ') + k : 'WS 0');
  const css = Object.entries(vars).map(([key, v]) => `${key}: ${v};`);
  if (style.borderRadius) css.push(`border-radius: ${style.borderRadius};`);
  let inner = e.node.innerHTML;
  if (img.width) inner = inner.replace('<img ', `<img style="width: ${img.width}; height: ${img.height};" `);
  return { state: S, html: `<div id="ov" class="${[...classes].join(' ')}" style="${css.join(' ')}">${inner}${extras.join('')}</div>` };
}
 
module.exports = { renderOverlay };
 
