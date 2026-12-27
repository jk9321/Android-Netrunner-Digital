/**
 * R-491: the deck's two phases in recorded games, one JSON line a game. READY at a Runner turn start: Umbrella is down or can be fetched,
 * and every ice on the server has an answer (a trojan on it, in the grip, taken back by Vernissage or fetched; Chromatophores where the ice
 * isn't a code gate; Propeller or Revolver with the counters for it). Real cards; memory and credits are not asked. GAMES, OUT, SHARD env.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { cardDef, findCardAnywhere, type GameState } from '../../src/core';
import { isAgenda, T, TROJANS, turns } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const name = (c: any): string => cardDef(c).title;
const kw = (c: any): string => (cardDef(c).keywords ?? '').toLowerCase();
const CH = 'Chromatophores', VERN = 'Urban Art Vernissage';
const power = (c: any): number => c.counters?.power ?? c.tokens?.power ?? 0;
const subs = (i: any): number => ((cardDef(i).text ?? '').match(/\[subroutine\]/g) ?? []).length || 1;
interface Kit { umbrella: boolean; hand: string[]; prop: number; revo: number; revoBoost: boolean; fetch: { by: string; from: string[] }[] }

/** What each ice still lacks, or null when all are answered: the smallest set of unanswered ice. */
function lacks(s: GameState, id: string, more: { umbrella?: boolean; chroma?: number; trojan?: number } = {}): string[] {
  const ice = s.corp.servers[id].ice as any[];
  const programs = s.runner.rig.programs as any[];
  const grip = s.runner.grip.map(name), stack = s.runner.stack.map(name), heap = s.runner.heap.map(name);
  const installed = [...programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(name);
  const kit: Kit = {
    umbrella: more.umbrella || [...grip, ...installed].includes('Umbrella'),
    hand: [...grip.filter(n => TROJANS.includes(n)), ...Array(more.chroma ?? 0).fill(CH), ...Array(more.trojan ?? 0).fill('Stowaway')],
    prop: programs.filter(c => name(c) === 'Propeller').reduce((n, c) => n + power(c), 0) + 4 * grip.filter(n => n === 'Propeller').length,
    revo: programs.filter(c => name(c) === 'Revolver').reduce((n, c) => n + power(c), 0) + 6 * grip.filter(n => n === 'Revolver').length,
    revoBoost: true,
    fetch: [
      ...[...grip, ...installed].filter(n => n === 'Self-modifying Code').map(() => ({ by: 'smc', from: stack })),
      ...[...grip, ...installed].filter(n => n === 'Simulchip').map(() => ({ by: 'chip', from: heap })),
      ...grip.filter(n => n === 'Muse').map(() => ({ by: 'muse', from: [...stack, ...heap] })),
    ],
  };
  const hasProp = kit.prop > 0 || [...grip, ...installed].includes('Propeller');
  const spare = installed.includes(VERN) ? programs.filter(c => TROJANS.includes(name(c)) && !ice.some(i => i.instanceId === c.hostedOnId)).map(name) : [];
  let best: string[] | null = null;
  const go = (k: number, kt: Kit, vern: boolean, bad: string[]): void => {
    if (best && bad.length >= best.length) return;
    if (k === ice.length) { best = bad; return; }
    const i = ice[k], gate = kw(i).includes('code gate'), str = cardDef(i).strength ?? 0;
    const on = programs.filter(c => c.hostedOnId === i.instanceId).map(name);
    const fits = (t: string) => TROJANS.includes(t) && (gate || t === CH);
    // Jeff's sorting: a code gate takes any trojan but Chromatophores (one already on the gate still counts)
    const send = (t: string) => fits(t) && (t === CH) === !gate;
    const viaU = (kt2: Kit, v = vern) => {
      if (kt2.umbrella) return go(k + 1, kt2, v, bad);
      const f = kt2.fetch.findIndex(x => x.from.includes('Umbrella'));
      if (f >= 0) go(k + 1, { ...kt2, umbrella: true, fetch: kt2.fetch.filter((_, y) => y !== f) }, v, bad);
    };
    if (str <= 5 && on.some(fits)) viaU(kt);
    if (kw(i).includes('barrier') && hasProp) { const need = Math.max(0, Math.ceil((str - 2) / 2)); if (kt.prop >= need) go(k + 1, { ...kt, prop: kt.prop - need }, vern, bad); }
    if (kw(i).includes('sentry') && kt.revo >= subs(i)) go(k + 1, { ...kt, revo: kt.revo - subs(i) }, vern, bad);
    if (str <= 5) {
      const h = kt.hand.findIndex(send);
      if (h >= 0) viaU({ ...kt, hand: kt.hand.filter((_, y) => y !== h) });
      if (vern && spare.some(send)) viaU(kt, false);
      kt.fetch.forEach((f, y) => { if (f.from.some(send)) viaU({ ...kt, fetch: kt.fetch.filter((_, z) => z !== y) }); });
    }
    kt.fetch.forEach((f, y) => {
      const rest = kt.fetch.filter((_, z) => z !== y);
      if (kw(i).includes('barrier') && f.from.includes('Propeller')) { const need = Math.max(0, Math.ceil((str - 2) / 2)); if (need <= 4) go(k + 1, { ...kt, fetch: rest, prop: kt.prop + 4 - need }, vern, bad); }
      if (kw(i).includes('sentry') && f.from.includes('Revolver') && subs(i) <= 6) go(k + 1, { ...kt, fetch: rest, revo: kt.revo + 6 - subs(i) }, vern, bad);
    });
    go(k + 1, kt, vern, [...bad, `${name(i)}${str > 5 ? ' (too strong)' : ''}`]);
  };
  go(0, kit, spare.length > 0, []);
  return best ?? [];
}
const canUmbrella = (s: GameState): boolean => {
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(name);
  const stack = s.runner.stack.map(name).includes('Umbrella'), heap = s.runner.heap.map(name).includes('Umbrella');
  return all.includes('Umbrella') || (stack && (all.includes('Self-modifying Code') || s.runner.grip.map(name).includes('Muse'))) || (heap && (all.includes('Simulchip') || s.runner.grip.map(name).includes('Muse')));
};

const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
for (const l of readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(x => x.startsWith('{') && x.includes('"moves"')).filter((_, i) => i % of === k)) {
  const g = JSON.parse(l);
  const all = turns(g);
  const states = all[0].states;
  const o: any = { seed: g.seed, corp: g.corp, win: g.winner ? g.winner === 'runner' : g.win === 'runner', turns: g.turns, rows: [], spend: [], engine: [], dry: null };
  for (const { at } of all) {
    const remotes = Object.values(at.corp.servers).filter(v => v.isRemote && v.ice.length);
    const big = remotes.sort((a, b) => Number(b.root.some(isAgenda)) - Number(a.root.some(isAgenda)) || b.ice.length - a.ice.length)[0];
    const row: any = { t: at.turnNumber, credits: at.runner.credits, u: canUmbrella(at), down: at.runner.rig.programs.some(c => name(c) === 'Umbrella') };
    for (const [key, id] of [['big', big?.id], ['hq', 'hq'], ['rd', 'rd']] as const) {
      if (!id || !at.corp.servers[id].ice.length) continue;
      const x: any = { ice: at.corp.servers[id].ice.length, lacks: lacks(at, id) };
      if (x.lacks.length || !row.u) x.fix = { umbrella: !lacks(at, id, { umbrella: true }).length, trojan: !lacks(at, id, { trojan: 1 }).length && row.u, chroma: !lacks(at, id, { chroma: 1 }).length && row.u, both: !lacks(at, id, { umbrella: true, chroma: 1 }).length };
      row[key] = x;
    }
    o.rows.push(row);
  }
  let had = false;
  g.moves.forEach((m: any, i: number) => {
    const b = states[i], s = states[i + 1];
    const read = (x: GameState) => new Map((x.runner.rig.programs as any[]).filter(c => ['Propeller', 'Revolver'].includes(name(c))).map(c => [c.instanceId, power(c)]));
    const p0 = read(b), p1 = read(s);
    if (p1.size) had = true;
    const srv = b.activeRun?.server;
    const iceAt: any = srv ? findCardAnywhere(b, (b.activeRun!.encounter as any)?.iceId ?? '') : null;
    for (const [id, n] of p0) { const n1 = p1.get(id); if (n1 !== undefined && n1 < n) o.spend.push({ t: b.turnNumber, i, by: T(b, id), n: n - n1, server: srv ? (b.corp.servers[srv].isRemote ? 'remote' : srv) : 'none', ice: iceAt ? name(iceAt) : null }); }
    if (m.type === 'BREAK_SUBROUTINE' && T(b, m.breakerInstanceId) === 'Umbrella') o.engine.push({ t: b.turnNumber, server: srv && b.corp.servers[srv].isRemote ? 'remote' : srv });
    if (s.activeRun === null || !s.activeRun) { if (b.activeRun) { const gained = s.runner.score; for (const x of o.spend) if (x.got === undefined) { x.got = b.activeRun.isSuccessful || s.log.slice(b.log.length).some((l: any) => l.message.startsWith('Run successful')); x.stole = gained - (x.before ?? gained); } } }
    for (const x of o.spend) if (x.before === undefined) x.before = b.runner.score;
    if (o.dry === null && had && [...p1.values()].every(n => n === 0) && !s.runner.grip.some(c => ['Propeller', 'Revolver'].includes(name(c)))) o.dry = s.turnNumber;
    else if (o.dry !== null && [...p1.values()].some(n => n > 0)) { o.dry = null; }
  });
  appendFileSync(process.env.OUT!, JSON.stringify(o) + '\n');
}
