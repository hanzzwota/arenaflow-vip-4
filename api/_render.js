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
    cut('const displayValue=', '\nconst row=')
  ].join('\n');
  const context = { S: null, node: null };
  vm.createContext(context);
  vm.runInContext('const $=()=>node;\n' + code + '\nthis.draw=draw;this.setRank=setRank;this.adjustRank=adjustRank;this.rankFromAccount=rankFromAccount;', context);
  return (engine = context);
}

// Terapkan data akun + hasil match baru ke state, lalu hasilkan HTML overlay.
function renderOverlay(state, account, results = []) {
  const e = load();
  const S = JSON.parse(JSON.stringify(state));
  e.S = S;
  const vars = {};
  e.node = { style: { setProperty: (k, v) => { vars[k] = v; } }, className: '', innerHTML: '' };
  if (S.rid == null) e.setRank(136);
  const a = account || {};
  const hasStars = a.stars !== undefined || a.points !== undefined;
  const rid = hasStars ? e.rankFromAccount({ rank_name: a.rank, division: a.division, stars: a.stars, points: a.points }) : null;
  for (const result of results) {
    S.m = [...S.m, result];
    if (rid === null) e.adjustRank(result === 'W' ? 1 : -1);
  }
  if (rid !== null) e.setRank(rid);
  e.draw();
  const style = Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' ');
  return { state: S, html: `<div id="ov" class="${e.node.className}" style="${style}">${e.node.innerHTML}</div>` };
}

module.exports = { renderOverlay };
