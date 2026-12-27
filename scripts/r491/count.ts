/** R-491 step 2: what the Runner does with the deck's own pieces, one JSON line a game. GAMES, OUT, SHARD env. Measurement only. */
import { appendFileSync, readFileSync } from 'node:fs';
import { activePrompt, cardDef, executeAction, getLegalActions, type GameState } from '../../src/core';
import { find, isAgenda, T, TROJANS, turns } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const KEY = [...TROJANS, 'Self-modifying Code', 'Simulchip', 'Umbrella', 'Muse', 'Urban Art Vernissage', 'Overclock'];
const VERN = 'Urban Art Vernissage';
const rig = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources] as any[];
const name = (c: any) => cardDef(c).title;
const down = (s: GameState, t: string) => rig(s).some(c => name(c) === t);
const iceOf = (s: GameState, id?: string): any => (id ? Object.values(s.corp.servers).flatMap(v => v.ice).find(i => i.instanceId === id) : undefined);

function count(g: any): any {
  const all = turns(g);
  const states = all[0]?.states ?? [];
  const o: any = { seed: g.seed, corp: g.corp, win: g.win === 'runner', turns: g.turns, dmg: [], muse: [], chroma: [], spent: [], vern: { hand: 0, pay: 0, down: 0, asked: [], took: 0 } };
  for (const { at } of all) {
    const v = at.runner.grip.filter((c: any) => name(c) === VERN).length;
    if (v && !down(at, VERN)) { o.vern.hand++; if (at.runner.credits >= (cardDef(at.runner.grip.find((c: any) => name(c) === VERN)!).cost ?? 0)) o.vern.pay++; }
    if (down(at, VERN)) o.vern.down++;
  }
  const live: any[] = [];
  let why = '';
  let passed: string[] = [];
  let broke = new Set<string>();
  let got = false;
  g.moves.forEach((m: any, i: number) => {
    const b = states[i];
    const s = states[i + 1];
    const t = b.turnNumber;
    if (b.activeRun && b.corp.servers[b.activeRun.server]) passed = b.corp.servers[b.activeRun.server].ice.map(x => x.instanceId);
    if (m.type === 'BREAK_SUBROUTINE') broke.add(m.breakerInstanceId);
    if (!b.activeRun && s.activeRun) { broke = new Set(); got = false; }
    if (s.log.slice(b.log.length).some((l: any) => l.message.startsWith('Run successful'))) got = true;
    if (b.activeRun && got) for (const p of live) if ((p.host && passed.includes(p.host)) || broke.has(p.id)) p.paid ??= t;
    if (m.player === 'runner') {
      const n = T(b, m.cardInstanceId);
      if (m.type === 'INSTALL_CARD' || m.type === 'USE_ABILITY') why = m.type === 'USE_ABILITY' ? n : 'click';
    }
    const had = new Set(rig(b).map(c => c.instanceId));
    for (const c of rig(s)) {
      if (had.has(c.instanceId)) continue;
      const n = name(c);
      const host = TROJANS.includes(n) ? iceOf(s, c.hostedOnId) : undefined;
      if (why === 'Muse') {
        const ready = [...b.runner.grip, ...b.runner.rig.programs].filter((x: any) => TROJANS.includes(name(x))).length;
        o.muse.push({ t, got: n, trojans: ready, stack: b.runner.stack.some((x: any) => name(x) === 'Umbrella'), umbrella: down(b, 'Umbrella') });
      }
      if (host || ['Self-modifying Code', 'Simulchip'].includes(why)) live.push({ t, i, name: n, by: why, id: c.instanceId, host: host?.instanceId, umbrella: down(s, 'Umbrella') });
      if (n === 'Chromatophores' && host) o.chroma.push({ t, umbrella: down(s, 'Umbrella'), rezzed: host.isRezzed, ice: name(host), gate: /code gate/i.test(cardDef(host).keywords ?? ''), type: cardDef(host).keywords });
      why = n === 'Muse' ? 'Muse' : why === 'Muse' ? '' : why;
    }
    const hit = s.log.slice(b.log.length).filter((l: any) => l.event === 'damage');
    if (hit.length) for (const c of b.runner.grip as any[]) if (KEY.includes(name(c)) && !s.runner.grip.some(x => x.instanceId === c.instanceId) && s.runner.heap.some(x => x.instanceId === c.instanceId) && c.instanceId !== m.cardInstanceId) o.dmg.push([t, name(c)]);
    const p = activePrompt(b) as any;
    if (p && p.side === 'runner' && b.activePlayer === 'runner' && T(b, p.source?.instanceId) === VERN && m.type === 'RESOLVE_PROMPT') {
      const remotes = Object.values(b.corp.servers).filter(v => v.isRemote && v.root.some(isAgenda)).map(v => v.id);
      const legal = getLegalActions(b, 'runner').filter(x => x.type === 'RESOLVE_PROMPT') as any[];
      const row: any = { t, remotes: remotes.length, trojans: legal.filter(x => x.choice.cardInstanceIds?.length).length };
      if (s.runner.grip.length > b.runner.grip.length) { row.took = true; o.vern.took++; }
      if (remotes.length) for (const x of legal) {
        const e = executeAction(b, x);
        if (activePrompt(e)) { row.more = true; continue; }
        for (const k of ['', 'IMDOF']) { const f = find(e, remotes, k, 400); if (f && f !== 'budget') (row[x.choice.cardInstanceIds?.length ? 'taken' : 'left'] ??= {})[k || 'base'] = f.line; }
      }
      o.vern.asked.push(row);
    }
  });
  o.spent = live.map(p => ({ t: p.t, i: p.i, name: p.name, by: p.by, umbrella: p.umbrella, paid: p.paid ?? null }));
  return o;
}
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(l => l.startsWith('{')).filter((_, i) => i % of === k).forEach(l => appendFileSync(process.env.OUT!, JSON.stringify(count(JSON.parse(l))) + '\n'));
