/** Jeff 12-27 23:58Z: "I tend to hold until I'm pretty sure there's an agenda in a remote, or unless I'm hammering R and d or HQ." Per Runner turn: the Runner's own guess of an agenda in each remote, the truth, and where pieces were spent. */
import { readFileSync } from 'node:fs';
import { cardDef, createInitialGameState, executeAction, findCardAnywhere, hasKeyword } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { onePool, rootAgendaBelief } from '../../src/ai/hiddenPool';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
/* eslint-disable @typescript-eslint/no-explicit-any */
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const N = (c: any) => cardDef(c).title;
const COUNTER = ['Propeller', 'Revolver'], KEPT = ['Self-modifying Code', 'Simulchip'];
const power = (s: any) => s.runner.rig.programs.filter((c: any) => COUNTER.includes(N(c))).reduce((n: number, c: any) => n + (c.tokens?.power ?? 0), 0);
const srvOf = (s: any, ice: string) => (Object.values(s.corp.servers).find((v: any) => v.ice.some((i: any) => i.instanceId === ice)) as any)?.id;
readFileSync(process.env.G!, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).forEach((g, gi) => {
  if (gi % of !== k) return;
  const moves = g.config ? g.moves : g.base.moves, seed = g.seed ?? g.config.seed;
  let s: any = g.config ? { ...createInitialGameState(deckGameSetup(g.config.seed, g.config.corpDeck, g.config.runnerDeck)), stops: g.startStops } : { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  let cur: any, prevTurn = -1; const since = new Map<string, number>();
  const flush = () => { if (cur) { for (const x of cur.spent) if (x.srv === 'next') x.srv = cur.runs.find((r: any) => r.i > x.i)?.srv ?? 'none'; console.log(JSON.stringify(cur)); cur = undefined; } };
  moves.forEach((m: any, i: number) => {
    const b = s;
    for (const v of Object.values(b.corp.servers) as any[]) if (v.isRemote) for (const c of v.root) if (!since.has(c.instanceId)) since.set(c.instanceId, b.turnNumber);
    if (b.activePlayer === 'runner' && b.turnNumber !== prevTurn && b.runner.clicks > 0 && m.player === 'runner') {
      flush(); prevTurn = b.turnNumber;
      const rem = asSide('runner', () => inDecision(b, 'runner', () => (Object.values(b.corp.servers) as any[]).filter(v => v.isRemote && v.root.some((c: any) => hiddenFromRunner(c) || cardDef(c).type_code === 'agenda')).map(v => {
        const known = v.root.some((c: any) => !hiddenFromRunner(c) && cardDef(c).type_code === 'agenda'), hid = v.root.filter((c: any) => hiddenFromRunner(c) || cardDef(c).type_code === 'agenda'), p = onePool(b, 'runner');
        return { srv: v.id, known, p: known ? 1 : +(1 - hid.reduce((n: number, c: any) => n * (1 - rootAgendaBelief(b, p, c)), 1)).toFixed(3), adv: Math.max(...hid.map((c: any) => c.advancementCounters)), wait: b.turnNumber - Math.min(...hid.map((c: any) => since.get(c.instanceId) ?? b.turnNumber)), ice: v.ice.length, up: v.ice.filter((x: any) => x.isRezzed).length, real: v.root.some((c: any) => cardDef(c).type_code === 'agenda') };
      })));
      const all = [...b.runner.rig.programs, ...b.runner.rig.hardware];
      cur = { who: g.config ? 'jeff' : 'ai', seed, turn: b.turnNumber, cr: b.runner.credits, umb: all.some(c => N(c) === 'Umbrella'), trojans: b.runner.grip.filter((c: any) => hasKeyword(c, 'trojan')).length, kept: all.filter(c => KEPT.includes(N(c))).length, keptHand: b.runner.grip.filter((c: any) => KEPT.includes(N(c))).length, power: power(b), rem, runs: [], spent: [], stolen: b.runner.score };
    }
    s = executeAction(s, m);
    if (!cur) return;
    if (s.turnNumber === cur.turn) {
      if (s.activeRun && !b.activeRun) cur.runs.push({ i, srv: s.activeRun.server });
      const run = b.activeRun?.server;
      const sp = (what: string, srv: string) => cur.spent.push({ i, what, srv });
      if (m.type === 'INSTALL_CARD' && m.player === 'runner' && m.hostInstanceId) { const c: any = findCardAnywhere(b, m.cardInstanceId); if (c && hasKeyword(c, 'trojan')) sp('trojan:' + N(c), srvOf(b, m.hostInstanceId) ?? '?'); }
      if (m.type === 'USE_ABILITY' && m.player === 'runner') {
        const c: any = m.cardInstanceId === b.runner.identity.instanceId ? b.runner.identity : findCardAnywhere(b, m.cardInstanceId); const t = c && N(c);
        if (m.cardInstanceId === b.runner.identity.instanceId) sp('arissana', run ?? 'next');
        if (KEPT.includes(t)) sp(t, run ?? 'next');
      }
      if (run && power(s) < power(b)) sp('counter', run);
    }
    cur.after = s.runner.score;
  });
  flush();
});
