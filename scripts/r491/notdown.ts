/** Why Umbrella isn't down: the first card that could bring it and what became of it, by turn 8 and by the end. GAMES=file.jsonl, one JSON line a game. */
import { readFileSync } from 'node:fs';
import { activePrompt, cardDef, executeAction, getLegalActions, type GameState } from '../../src/core';
import { start, T, TROJANS } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const name = (c: any): string => cardDef(c).title;
const WAYS = ['Umbrella', 'Muse', 'Self-modifying Code'];
const rigOf = (s: GameState): any[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
interface Way { id: string; n: string; from: number; fate: string; at: number; got?: string; due?: boolean; inRun?: boolean; pay?: number; tro?: string[]; rich: boolean; room: boolean; both: boolean; money: number; big: boolean }
for (const line of readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(l => l.startsWith('{'))) {
  const g = JSON.parse(line);
  let s = start(g);
  const all = s.runner.stack.length + s.runner.grip.length;
  const ways = new Map<string, Way>();
  const at: Record<number, any> = {};
  const clicks: Record<string, number> = { draw: 0, drawCard: 0, run: 0, credit: 0, creditCard: 0, install: 0, other: 0 };
  let down = 0, turn = 0, trojan = 0, breaker = 0, fetching: Way | null = null, bad = '';
  const fetched: string[] = [];
  const cut = (upto: number) => ({ down: down > 0, ways: [...ways.values()].filter(w => w.from <= upto).map(w => ({ ...w })) });
  let by8: any = null;
  for (const m of g.moves as any[]) {
    if (!by8 && (s.turnNumber > 8)) by8 = cut(8);
    const free = s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;
    if (free && turn !== s.turnNumber) { turn = s.turnNumber; at[turn] = { seen: all - s.runner.stack.length, credits: s.runner.credits, grip: s.runner.grip.length, trojan: trojan > 0, breaker: breaker > 0, ...clicks }; }
    for (const c of [...s.runner.grip, ...rigOf(s)] as any[]) if (turn > 0 && WAYS.includes(name(c)) && !ways.has(c.instanceId)) ways.set(c.instanceId, { id: c.instanceId, n: name(c), from: s.turnNumber, fate: 'held', at: 0, rich: false, room: false, both: false, money: 0, big: false });
    if (free) for (const w of ways.values()) if (w.fate === 'held') {
      const inHand = s.runner.grip.some(c => c.instanceId === w.id);
      const legal = (getLegalActions(s, 'runner') as any[]).filter(a => a.cardInstanceId === w.id && ['INSTALL_CARD', 'USE_ABILITY'].includes(a.type));
      const rich = s.runner.credits >= (w.n === 'Umbrella' ? 3 : 5);
      const room = !inHand || legal.some(a => !a.trashFirst?.length);
      w.rich ||= rich; w.room ||= room; w.both ||= rich && room; w.money = Math.max(w.money, s.runner.credits); w.big ||= legal.length > 0;
    }
    // Propeller or Revolver on the rig and a trojan at hand or on an ice, before this move
    const ready = rigOf(s).some(c => ['Propeller', 'Revolver'].includes(name(c))) && [...s.runner.grip, ...rigOf(s)].some(c => TROJANS.includes(name(c)));
    let n: GameState;
    try { n = executeAction(s, m); } catch (e) { bad = String(e).slice(0, 90); break; }
    if (m.player === 'runner' && s.activePlayer === 'runner') {
      const t = m.cardInstanceId ? T(s, m.cardInstanceId) : '';
      if (m.type === 'DRAW_CARD') clicks.draw++;
      else if (m.type === 'GAIN_CREDIT') clicks.credit++;
      else if (m.type === 'INITIATE_RUN' || t === 'Overclock' && m.type === 'PLAY_OPERATION_OR_EVENT' || t === 'Conduit' && m.type === 'USE_ABILITY') clicks.run++;
      else if (t === 'Ritual' || t === 'Dr. Nuka Vrolyck' && m.type === 'USE_ABILITY') clicks.drawCard++;
      else if (t === 'Creative Commission') clicks.creditCard += 1 + Math.max(0, s.runner.clicks - 1 - n.runner.clicks);
      else if (m.type === 'INSTALL_CARD') clicks.install++;
      else if (n.runner.clicks < s.runner.clicks) clicks.other++;
      if ((m.type === 'INSTALL_CARD' && t === 'Muse') || (m.type === 'USE_ABILITY' && t === 'Self-modifying Code')) { fetching = ways.get(m.cardInstanceId) ?? null; }
    } else if (m.type === 'USE_ABILITY' && m.player === 'runner' && T(s, m.cardInstanceId) === 'Self-modifying Code') fetching = ways.get(m.cardInstanceId) ?? null;
    for (const l of n.log.slice(s.log.length)) if (/ install Muse \(Arissana/.test(l.message)) fetching = [...ways.values()].find(w => w.n === 'Muse' && w.fate === 'held' && !s.runner.grip.some(c => c.instanceId === w.id && n.runner.grip.some(x => x.instanceId === w.id))) ?? null;
    const before = new Set(rigOf(s).map(c => c.instanceId));
    const fresh = rigOf(n).filter(c => !before.has(c.instanceId));
    if (fetching) {
      const got = fresh.find(c => c.instanceId !== fetching!.id);
      if (got) { fetching.fate = 'used'; fetching.due = ready; fetching.inRun = !!s.activeRun; fetching.pay = s.runner.credits; fetching.tro = [...s.runner.grip, ...rigOf(s)].map(name).filter(x => TROJANS.includes(x)); fetching.got = name(got); fetching.at = s.turnNumber; fetched.push(name(got)); fetching = null; }
      else if (!activePrompt(n) && fetching.fate === 'held' && !(n.runner.grip.some(c => c.instanceId === fetching!.id))) { fetching.fate = 'used'; fetching.due = ready; fetching.inRun = !!s.activeRun; fetching.pay = s.runner.credits; fetching.tro = [...s.runner.grip, ...rigOf(s)].map(name).filter(x => TROJANS.includes(x)); fetching.got = 'nothing'; fetching.at = s.turnNumber; fetching = null; }
    }
    for (const w of ways.values()) if (w.fate === 'held') {
      const isIn = [...n.runner.grip, ...rigOf(n)].some(c => c.instanceId === w.id);
      if (w.n === 'Umbrella' && rigOf(n).some(c => c.instanceId === w.id)) { w.fate = 'down'; w.at = s.turnNumber; }
      else if (!isIn && !fetching) { const p = activePrompt(s) as any; w.fate = p?.kind === 'discard' || m.type === 'DISCARD' || m.type === 'DISCARD_CARDS' ? 'discarded' : /damage/.test(n.log.slice(s.log.length).map(l => l.message).join(' ')) ? 'damage' : 'trashed'; w.at = s.turnNumber; }
    }
    if (!down && rigOf(n).some(c => name(c) === 'Umbrella')) down = s.turnNumber;
    if (!trojan && [...n.runner.grip, ...rigOf(n)].some(c => TROJANS.includes(name(c)))) trojan = s.turnNumber;
    if (!breaker && rigOf(n).some(c => ['Propeller', 'Revolver'].includes(name(c)))) breaker = s.turnNumber;
    s = n;
  }
  if (!by8) by8 = cut(8);
  console.log(JSON.stringify({ seed: g.seed, corp: g.corp, win: s.winner, sameEnd: g.win === 'x' || g.win === s.winner, bad, turns: s.turnNumber, down, by8, end: cut(999), at, fetched, heap: s.runner.heap.some(c => name(c) === 'Umbrella') }));
}
