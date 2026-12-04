/**
 * R-C1 CP2 speed, F143 trace: one saved runLine question (trace.ts SAVE) asked again on a scratch tree whose walk reports
 * its memo misses with the state; reports, per ice position, the misses and how many values each state field takes there,
 * and what the misses would be with one field left out of the key (the field's share of the fan-out).
 *   ARGS="Q=node_modules/.cache/f143/out/q-....bin" npx vite-node scripts/archive/runner-rework/cp2-speed/replay.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deserialize } from 'node:v8';
import { makeTree, PROTO, TRACE } from '../../../runner-rework/cp2-speed/patches';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const Q = process.env.Q!;
async function main() {
  const dir = makeTree(resolve('node_modules/.cache/f143/replay'), [...TRACE, ...PROTO]);
  await import(/* @vite-ignore */ join(dir, 'src/ai/index.ts'));
  const { runLine } = await import(/* @vite-ignore */ join(dir, 'src/ai/runner/runLine.ts'));
  const runs = await import(/* @vite-ignore */ join(dir, 'src/ai/runs.ts'));
  const { state, server, options, opts } = deserialize(readFileSync(Q));
  if (opts.worth) opts.worth = (e: any) => (e.kind === 'breach' ? 1 : 0);
  const misses: { pos: string; ws: any }[] = [];
  let nodes = 0;
  let hits = 0;
  (globalThis as any).__f143 = { n: () => void nodes++, hit: () => void hits++, miss: (key: string, _pos: number, ws: any) => misses.push({ pos: key.split('|').slice(0, 2).join('|'), ws }) };
  const { gatherRun } = await import(/* @vite-ignore */ join(dir, 'src/ai/runner/walkView.ts'));
  const { cardDef } = await import(/* @vite-ignore */ join(dir, 'src/core/index.ts'));
  const g = gatherRun(state, server, options);
  if (typeof g !== 'string') {
    for (const i of g.target.ice)
      console.log(
        `ice ${i.id} rezzed=${i.rezzed} types=${i.types} subs: ${i.subs.map((f: any) => f.does.map((e: any) => e.kind + (e.what ? ':' + e.what : '')).join('+') + (f.unless ? ' unless ' + JSON.stringify(f.unless) : '') + (f.orEndRun ? ' orEnd' : '')).join(' / ')} enc=${JSON.stringify(i.encounterFacts ?? null)} bioroid=${i.bioroid} breakClicks=${i.breakClicks} self=${i.selfCredits}`,
      );
    console.log(
      'rig',
      g.rig.map((c: any, k: number) => `${k}:${cardDef(c).title}(${cardDef(c).type_code})`).join(' '),
      'plans',
      Object.entries(g.board.plans)
        .map(([k, v]: any) => `${k}=${v.length}`)
        .join(' '),
      'clicks',
      g.clicks,
      'pool',
      g.pool,
      'grip',
      g.first.grip,
    );
  }
  if (process.env.MARKS) {
    (globalThis as any).__f143 = { n: () => void nodes++ };
    const t1 = performance.now();
    const base = runLine(state, server, options, opts);
    const m1 = performance.now() - t1;
    const n1 = nodes;
    nodes = 0;
    (globalThis as any).__f143marks = true;
    const ms2: any[] = [];
    (globalThis as any).__f143 = { n: () => void nodes++, miss: (key: string, _p: number, ws: any) => ms2.push({ pos: key.split('|')[0], ws }) };
    const t2 = performance.now();
    const b = runLine(state, server, options, opts);
    const m2 = performance.now() - t2;
    (globalThis as any).__f143marks = false;
    if (typeof g !== 'string') {
      const R = new Set<number>();
      for (const list of Object.values(g.board.plans) as any[])
        for (const p of list) {
          R.add(p.breaker);
          if (p.counter) R.add(p.counter.idx);
        }
      for (const b of g.board.bypasses) R.add(b.idx);
      for (const i of g.target.ice as any[]) {
        i.botulus.forEach((x: number) => R.add(x));
        i.bypassers.forEach((b: any) => R.add(b.idx));
        i.rezPays.forEach(([x]: any) => R.add(x));
        i.granters.forEach((x: number) => R.add(x));
      }
      for (const b of g.board.runBegins) {
        R.add(b.idx);
        if (b.trashForCost) g.rig.forEach((_: any, k: number) => R.add(k));
      }
      g.board.rig.forEach((r: any, k: number) => r.counted && R.add(k));
      const odd = g.board.rigOdd ?? [];
      const canon = (ws: any) => {
        const read = ws.gone.filter((x: number) => R.has(x));
        const un = ws.gone.filter((x: number) => !R.has(x));
        return `${read}|o${un.filter((x: number) => odd[x]).length}e${un.filter((x: number) => !odd[x]).length}`;
      };
      const byPos = new Map<string, Set<string>>();
      for (const m of ms2) {
        const k = `${m.pos}`;
        if (!byPos.has(k)) byPos.set(k, new Set());
        const w = { ...m.ws, gone: canon(m.ws), damage: 0, core: 0, discard: 0, labels: [], noSteal: false };
        byPos.get(k)!.add(JSON.stringify(w));
      }
      const cl = new Map<string, number>();
      for (const m of ms2)
        if (m.pos === '0')
          cl.set(
            `${m.ws.clicks}/${m.ws.grip}/${m.ws.tags}/${m.ws.stealth}/${m.ws.hosted}/${m.ws.fund}/${m.ws.used}/${m.ws.usedRun}/${m.ws.enc}/${m.ws.virus}/${m.ws.power}`,
            (cl.get(`${m.ws.clicks}/${m.ws.grip}/${m.ws.tags}/${m.ws.stealth}/${m.ws.hosted}/${m.ws.fund}/${m.ws.used}/${m.ws.usedRun}/${m.ws.enc}/${m.ws.virus}/${m.ws.power}`) ?? 0) + 1,
          );
      console.log(
        'pos0 clicks/grip/tags/stealth/hosted/fund/used/usedRun/enc/virus/power',
        [...cl]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 12)
          .map(([k, v]) => `${k}=${v}`)
          .join('  '),
      );
      console.log('read set', [...R].sort((a, b) => a - b).join(','), 'misses marks-off', ms2.length, 'canonical-gone distinct by pos', [...byPos].map(([k, v]) => `${k}:${v.size}`).join(' '));
    }
    console.log(JSON.stringify({ marks: 'off vs on', base: { worth: base.worth, nodes: n1, ms: Math.round(m1) }, proto: { worth: b.worth, nodes, ms: Math.round(m2) }, same: base.worth === b.worth }));
    return;
  }
  const t0 = performance.now();
  const a = runLine(state, server, options, opts);
  const ms = performance.now() - t0;
  console.log(JSON.stringify({ q: Q.split('/').pop(), server, opts: Object.keys(opts), options, nodes, hits, misses: misses.length, ms: Math.round(ms), worth: a.worth, line: a.line.length }));
  const fields = Object.keys(misses[0]?.ws ?? {}).filter(f => !['moved'].includes(f));
  const val = (ws: any, f: string) => JSON.stringify(ws[f]);
  const byPos = new Map<string, any[]>();
  for (const m of misses) {
    if (!byPos.has(m.pos)) byPos.set(m.pos, []);
    byPos.get(m.pos)!.push(m.ws);
  }
  for (const [p, list] of byPos) {
    const vary: string[] = [];
    for (const f of fields) {
      const vals = new Set(list.map(ws => val(ws, f)));
      if (vals.size <= 1) continue;
      // misses with f left out of the key (distinct states over the other fields)
      const without = new Set(
        list.map(ws =>
          fields
            .filter(g => g !== f)
            .map(g => val(ws, g))
            .join('|'),
        ),
      ).size;
      vary.push(`${f}:${vals.size}(w/o ${without})`);
    }
    console.log(`pos ${p} misses ${list.length}  ${vary.join('  ')}`);
  }
  // The labels: each distinct label's price (knownSubroutineCost on the text, 2 when unknown)
  const labels = new Set(misses.flatMap(m => m.ws.labels ?? []));
  const priced = [...labels].map(l => {
    const [where, kind, text] = l.split('|');
    return { where, kind, text: text.slice(0, 70), price: text ? (runs.knownSubroutineCost(state, text) ?? 2) : 'sub label' };
  });
  console.log(JSON.stringify({ distinctLabels: labels.size, priced }));
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
