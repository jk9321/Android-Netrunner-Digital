// Look-ahead overrides of the rules (SC_OVERRIDES=1 stderr lines from play.ts runs): from/to table and simple-rule v playout read.
// node scripts/simple-corp/overrides.mjs <stderr files>
import { readFileSync } from 'node:fs';
const lines = process.argv.slice(2).flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('OVERRIDE ')).map(l => JSON.parse(l.slice(9))));
const kind = d => {
  const m = d.match(/^(\w+)(?: (\w+):([^>]*?))?(?: -> (\S+))?$/);
  if (!m) return d;
  const [, type, t, , where] = m;
  const srv = !where ? '' : where.startsWith('new') ? 'new remote' : /^(hq|rd|archives)/.test(where) ? where.replace(/\(.*/, '').toUpperCase().replace('RD', 'R&D').replace('ARCHIVES', 'Archives') : 'remote';
  if (type === 'INSTALL_CARD') return t === 'agenda' ? `agenda -> ${srv}` : t === 'ice' ? `ice -> ${srv}` : `${t} -> ${srv}`;
  if (type === 'PLAY_OPERATION_OR_EVENT') return 'operation';
  if (type === 'GAIN_CREDIT') return 'credit click';
  if (type === 'DRAW_CARD') return 'draw';
  if (type === 'ADVANCE_CARD') return 'advance';
  if (type === 'USE_ABILITY') return 'ability';
  return type.toLowerCase();
};
const n = lines.length;
console.log('overrides', n);
const pair = {};
for (const o of lines) { const k = `${kind(o.rules)}  =>  ${kind(o.picked)}`; pair[k] = (pair[k] ?? 0) + 1; }
for (const [k, v] of Object.entries(pair).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(v).padStart(4), (100 * v / n).toFixed(0).padStart(3) + '%', k);
const from = {}, to = {};
for (const o of lines) { from[kind(o.rules)] = (from[kind(o.rules)] ?? 0) + 1; to[kind(o.picked)] = (to[kind(o.picked)] ?? 0) + 1; }
console.log('\nFROM', Object.entries(from).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' | '));
console.log('TO  ', Object.entries(to).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' | '));
// Would a simple general rule have made the look-ahead's pick? (a first read by move kinds, not per-board)
const cls = o => {
  const f = kind(o.rules), t = kind(o.picked);
  if (f === 'ice -> R&D') return 'rule: R&D ice only when dig odds favour the Runner (R1/H3)';
  if (t === 'agenda -> remote' && f !== 'agenda -> remote') return 'rule: use an open window before money/trash (W2)';
  if (f === 'agenda -> remote' && /ice -> (remote|new remote)/.test(t)) return 'rule: remote not ready yet, build first (S2 hold walk)';
  if (/ice -> (HQ|R&D|remote|new remote)/.test(f) && /ice ->/.test(t)) return 'rule: which server gets the ice (H2/H3/S1)';
  if (t === 'purge_virus' || f === 'purge_virus') return 'rule: purge timing (C6)';
  if ((f === 'agenda -> remote' || f === 'advance') ) return 'playout: hold/slow an agenda line (exact credits, leaf price)';
  if (t === 'draw') return 'playout: draw over the rules pick (guessed draw)';
  return 'playout: money/support choice (card effects, exact credits)';
};
const c = {};
for (const o of lines) c[cls(o)] = (c[cls(o)] ?? 0) + 1;
console.log('\nSIMPLE RULE OR PLAYOUT');
for (const [k, v] of Object.entries(c).sort((a, b) => b[1] - a[1])) console.log(String(v).padStart(4), (100 * v / n).toFixed(0).padStart(3) + '%', k);
