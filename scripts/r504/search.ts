/**
 * R-491 step 2: at every Runner turn start of recorded games, is there a line this turn that steals (remote) or gives a
 * point or more of agendas an access (HQ), and which tools the steal line lacks does it need? Measurement only.
 *   GAMES=file.jsonl SHARD=0/4 OUT=out.jsonl bun scripts/r491/search.ts
 * Tools: I an install during the run (Arissana; on guessed boards also Self-modifying Code and Simulchip, answered to the ice met),
 * M a program trashed for memory, D a third or fourth set-up play, O the run made with Overclock, F a search card fetching another
 * program than the Runner's own answer. Whether a run steals is the walk's word (stealEnd). Plays that draw are left out.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, isLegalAction, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withPricing } from '../../src/ai/pricing';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { decisionSeedFor, HIDDEN_DRAW_SAMPLE } from '../../src/ai/turnPlanner';
import { stealEnd } from '../../src/ai/runner/read';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const T = (s: GameState, id: string): string => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : id; };
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;
export const TROJANS = ['Chromatophores', 'Stowaway', 'Pichação', 'Hush', 'Monkeywrench', 'Slap Vandal'];
const PROGRAMS = [...TROJANS, 'Umbrella', 'Propeller', 'Revolver', 'Coalescence'];
const PLAYS = [...PROGRAMS, 'Muse', 'Self-modifying Code', 'Simulchip', 'DZMZ Optimizer', 'LilyPAD', 'Creative Commission'];
export const isAgenda = (c: any) => cardDef(c).type_code === 'agenda';
const points = (c: any) => cardDef(c).agenda_points ?? 0;
export interface Node { s: GameState; line: string[]; tools: string; plays: number; arissana: boolean; steps: Step[] }
/** A play and the answers it was given, by name; `run`: made during the run. */
export interface Step { a: any; label: string; run: boolean }
let asked = 0;
let budget = 0;
class Over extends Error {}

const shown = (s: GameState, id: string): GameState => {
  const v = s.corp.servers[id];
  const show = (c: any) => (c.isRezzed ? c : { ...c, runnerKnows: true });
  return { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [id]: { ...v, ice: v.ice.map(show), root: v.root.map(show) } } } };
};
/** Points a run on the server is worth here by the walk: the remote's agendas, or HQ's per access; 0 where it can't get in to steal. */
function gets(s: GameState, id: string): number {
  const v = s.corp.servers[id];
  if (!v || s.runner.clicks < 1) return 0;
  const pts = id === 'hq' ? s.corp.hq.filter(isAgenda).reduce((n, c) => n + points(c), 0) / Math.max(1, s.corp.hq.length) : v.root.filter(isAgenda).reduce((n, c) => n + points(c), 0);
  if (pts < 1) return 0;
  if (asked++ > budget) throw new Over();
  const { reaches, end } = withPricing({ side: 'runner' } as any, () => stealEnd(shown(s, id), id));
  return reaches && end && !end.noSteal ? pts : 0;
}
const agents = () => ({ corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });

/** The boards a play can end on, its prompts answered every relevant way; `own`: every answer was the Runner's own. */
function ends(s0: GameState, a: GameAction, ice: Set<string>): { s: GameState; label: string; own: boolean }[] {
  const out: { s: GameState; label: string; own: boolean }[] = [];
  const go = (s: GameState, label: string, own: boolean, depth: number): void => {
    const p = activePrompt(s) as any;
    if (!p) { if (!s.winner && !s.activeRun && s.activePlayer === 'runner') out.push({ s, label, own }); return; }
    if (depth > 8) return;
    if (p.side !== 'runner') { const g = new GameRunner(s, agents()); if (g.step()) go(g.state, label, own, depth + 1); return; }
    const legal = getLegalActions(s, 'runner').filter(x => x.type === 'RESOLVE_PROMPT') as any[];
    if (p.kind === 'effect_choice' && p.options.some((o: any) => o.id === 'no')) { const no = legal.find(x => x.choice.optionId === 'no'); if (no) return go(executeAction(s, no), label, own, depth + 1); }
    let mine: any = null;
    const pick = () => (mine ??= createAgent('runner', 'normal').chooseAction(s));
    const seen = new Set<string>();
    for (const x of legal) {
      let l = '';
      if (x.choice.kind === 'effect_cards') {
        if (x.choice.cardInstanceIds.length !== 1) continue;
        const t = T(s, x.choice.cardInstanceIds[0]);
        if (!PROGRAMS.includes(t) && t !== 'Muse') continue;
        l = t + (x.choice.trashFirst?.length ? `(trash ${x.choice.trashFirst.map((i: string) => T(s, i)).sort()})` : '');
        if ((x.choice.trashFirst?.length ?? 0) > 2) continue;
      } else if (x.choice.kind === 'effect_choice') {
        if (p.options.some((o: any) => ice.has(o.id)) && !ice.has(x.choice.optionId)) continue;
        l = ice.has(x.choice.optionId) ? `@${x.choice.optionId.slice(-4)}` : String(x.choice.optionId);
      } else continue;
      if (seen.has(l)) continue;
      seen.add(l);
      const card = x.choice.kind === 'effect_cards' && pick()?.choice?.cardInstanceIds?.[0];
      const same = x.choice.kind !== 'effect_cards' || (card && T(s, card) === T(s, x.choice.cardInstanceIds[0]));
      let y: GameState; try { y = executeAction(s, x); } catch { continue; }
      go(y, `${label} ${l}`, own && same, depth + 1);
    }
  };
  let s: GameState; try { s = executeAction(s0, a); } catch { return out; }
  go(s, '', true, 0);
  return out;
}
const sig = (n: Node): string => {
  const r = n.s.runner; const f = (c: any) => `${c.cardCode}:${c.hostedOnId ?? ''}:${JSON.stringify(c.tokens ?? {})}`;
  return [r.credits, r.clicks, n.arissana, n.tools, r.grip.map(c => c.cardCode).sort(), r.rig.programs.map(f).sort(), r.rig.hardware.map(f).sort(), r.rig.resources.map(f).sort()].join('|');
};
const withTool = (tools: string, t: string) => (tools.includes(t) ? tools : [...tools, t].sort().join(''));

/** The next boards from a node with the tools allowed; `inRun`: only plays that take no click and can be made during a run. */
function next(n: Node, allow: string, ids: string[], inRun: boolean): Node[] {
  const s = n.s, out: Node[] = [];
  const ice = new Set(ids.flatMap(id => s.corp.servers[id]?.ice.map(i => i.instanceId) ?? []));
  const add = (from: GameState, a: any, tools: string, what: string, free: boolean) => {
    for (const e of ends(from, a, ice)) {
      const t = e.own ? tools : withTool(tools, 'F');
      const plays = n.plays + (free ? 0 : 1);
      const t2 = plays > 2 ? withTool(t, 'D') : t;
      if ([...t2].some(x => !allow.includes(x)) || plays > 4) continue;
      out.push({ s: e.s, line: [...n.line, `${what}${e.label}`], tools: t2, plays, arissana: n.arissana || what.startsWith('Arissana'), steps: [...n.steps, { a, label: e.label, run: inRun || free }] });
    }
  };
  const seen = new Set<string>();
  const installs = (from: GameState, tools: string, name: string, free: boolean) => {
    const legal = getLegalActions(from, 'runner').filter(a => a.type === 'INSTALL_CARD') as any[];
    for (const c of from.runner.grip) {
      const t = T(from, c.instanceId);
      if (!PLAYS.includes(t) || seen.has(name + t)) continue;
      if (free && cardDef(c).type_code !== 'program') continue;
      seen.add(name + t);
      const mine = legal.filter(a => a.cardInstanceId === c.instanceId && (!TROJANS.includes(t) || ice.has(a.hostInstanceId)));
      for (const a of mine) add(from, a, tools, `${name}${t}${a.hostInstanceId ? `@${a.hostInstanceId.slice(-4)}` : ''}`, free);
      if (mine.length || !allow.includes('M') || cardDef(c).type_code !== 'program') continue;
      const hosts = TROJANS.includes(t) ? [...ice] : [undefined];
      for (const h of hosts) for (const p of from.runner.rig.programs) {
        const a: any = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: c.instanceId, ...(h ? { hostInstanceId: h } : {}), trashFirst: [p.instanceId] };
        if (isLegalAction(from, a)) add(from, a, withTool(tools, 'M'), `${name}${t}${h ? `@${h.slice(-4)}` : ''}(trash ${T(from, p.instanceId)})`, free);
      }
    }
  };
  if (!inRun && s.runner.clicks > 1) {
    installs(s, n.tools, '', false);
    for (const c of s.runner.grip) if (T(s, c.instanceId) === 'Creative Commission' && s.runner.clicks > 2) {
      const a = getLegalActions(s, 'runner').find((x: any) => x.type === 'PLAY_OPERATION_OR_EVENT' && x.cardInstanceId === c.instanceId);
      if (a) { add(s, a, n.tools, 'Creative Commission', false); break; }
    }
  }
  for (const a of getLegalActions(s, 'runner') as any[]) {
    if (a.type !== 'USE_ABILITY') continue;
    const t = T(s, a.cardInstanceId);
    if ((t === 'Coalescence' && !inRun) || t === 'Self-modifying Code' || t === 'Simulchip') { if (seen.has('use' + t)) continue; seen.add('use' + t); add(s, a, inRun ? withTool(n.tools, 'I') : n.tools, `use ${t}:`, inRun); }
  }
  // Arissana during the run: an install that takes no click (one is lent), once a turn
  if (allow.includes('I') && !n.arissana) installs({ ...s, runner: { ...s.runner, clicks: s.runner.clicks + 1 } }, withTool(n.tools, 'I'), 'Arissana: ', true);
  return out;
}
/** The run from this node: as it stands, or with Overclock in the grip. */
function run(n: Node, allow: string, ids: string[]): { id: string; pts: number; tools: string; how: string } | null {
  for (const id of ids) { const p = gets(n.s, id); if (p) return { id, pts: p, tools: n.tools, how: `RUN ${id}` }; }
  if (!allow.includes('O') || n.s.runner.credits < 1 || !n.s.runner.grip.some(c => T(n.s, c.instanceId) === 'Overclock')) return null;
  const rich = { ...n.s, runner: { ...n.s.runner, credits: n.s.runner.credits + 4 } };
  for (const id of ids) { const p = gets(rich, id); if (p) return { id, pts: p, tools: withTool(n.tools, 'O'), how: `OVERCLOCK ${id}` }; }
  return null;
}
/** Resets the count of walks asked. */
export const fresh = (max: number): void => { asked = 0; budget = max; };
export interface Found { line: string[]; tools: string; id: string; pts: number; credits: number; node: Node }
/** The line with the fewest plays, then credits, that the tools allow. */
export function find(s0: GameState, ids: string[], allow: string, max: number): Found | 'budget' | null {
  if (!ids.length) return null;
  asked = 0; budget = max;
  try {
    let layer: Node[] = [{ s: s0, line: [], tools: '', plays: 0, arissana: false, steps: [] }];
    const seen = new Set(layer.map(sig));
    for (let d = 0; d <= (allow.includes('D') ? 6 : 4) && layer.length; d++) {
      for (let k = 0; k < 4; k++) for (const n of layer) {
        if (n.s.runner.clicks <= k) continue;
        const b = k ? { ...n, s: { ...n.s, runner: { ...n.s.runner, clicks: n.s.runner.clicks - k, credits: n.s.runner.credits + k } } } : n;
        const r = run(b, allow, ids);
        if (r) return { line: [...n.line, ...Array(k).fill('credit'), r.how], tools: r.tools, id: r.id, pts: r.pts, credits: k, node: n };
      }
      const nxt: Node[] = [];
      for (const n of layer) for (const m of next(n, allow, ids, false)) { const g = sig(m); if (!seen.has(g)) { seen.add(g); nxt.push(m); } }
      layer = nxt;
    }
    return null;
  } catch (e) { if (e instanceof Over) return 'budget'; throw e; }
}
export const start = (g: any): GameState => g.config ? ({ ...createInitialGameState(deckGameSetup(g.config.seed, g.config.corpDeck, g.config.runnerDeck)), stops: g.startStops }) as GameState : ({ ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } }) as GameState;
/** Every Runner turn's first free moment: its position and the index of the next move. */
export function turns(g: any): { at: GameState; i: number; states: GameState[] }[] {
  const states = [start(g)];
  (globalThis as any).replaying = true; try {
  for (const m of g.moves) states.push(executeAction(states[states.length - 1], m));
  } finally { (globalThis as any).replaying = false; }
  const out: { at: GameState; i: number; states: GameState[] }[] = [];
  let turn = 0;
  states.forEach((b, i) => { if (i < g.moves.length && !b.winner && b.activePlayer === 'runner' && b.turnNumber !== turn && b.runner.clicks > 0 && !b.activeRun && !activePrompt(b) && g.moves[i].player === 'runner') { turn = b.turnNumber; out.push({ at: b, i, states }); } });
  return out;
}
export const guess = (s: GameState, j: number): GameState => { const seed = (decisionSeedFor(s, 'runner') ^ Math.imul(j + 1, 0x9e3779b9)) >>> 0; return withPricing({ decisionSeed: seed } as any, () => guessRunnerView(s, HIDDEN_DRAW_SAMPLE)); };

/** The board after a step made on another deal of the hidden cards: the same play, answered the same way. */
export function redo(s: GameState, step: Step, ids: string[]): GameState | null {
  const ice = new Set(ids.flatMap(id => s.corp.servers[id]?.ice.map(i => i.instanceId) ?? []));
  if (!isLegalAction(s, step.a)) return null;
  return ends(s, step.a, ice).find(e => e.label === step.label)?.s ?? null;
}
/** The run from here that steals, with up to two installs made during it where `allow` has them. */
export function adapt(s: GameState, ids: string[], allow: string): { pts: number; how: string; steps: Step[] } | null {
  let layer: Node[] = [{ s, line: [], tools: '', plays: 0, arissana: false, steps: [] }];
  for (let d = 0; d <= (allow.includes('I') ? 2 : 0); d++) {
    for (const n of layer) { const r = run(n, allow, ids); if (r) return { pts: r.pts, how: r.how, steps: n.steps }; }
    layer = layer.flatMap(n => (allow.includes('I') ? next(n, allow, ids, true) : []));
  }
  return null;
}
/**
 * A line the Runner could fairly pick: found on one of two guessed boards, its set-up plays then made on eight other
 * guesses, where it takes a point or more a board on average. Installs during the run answer the ice of each board.
 */
export function fair(at: GameState, ids: string[], allow: string, max: number): { line: string[]; pts: number; credits: number; id: string; prep: Step[] } | null {
  let looked = 0;
  for (let j = 0; j < 5 && looked < 2; j++) {
    const b = guess(at, j);
    const open = ids.filter(id => id === 'hq' || b.corp.servers[id]?.root.some(isAgenda));
    if (!open.length) continue;
    looked++;
    const f = find(b, open, allow, max);
    if (!f || f === 'budget') continue;
    const held = (x: Step) => x.run || (allow.includes('I') && /^(Self-modifying Code|Simulchip)$/.test(T(b, x.a.cardInstanceId)) && x.a.type === 'USE_ABILITY');
    const prep = f.node.steps.filter(x => !held(x));
    let sum = 0;
    try {
      for (let k = 0; k < 8; k++) {
        asked = 0; budget = max;
        let s: GameState | null = guess(at, 20 + k);
        for (const x of prep) s = s && redo(s, x, [f.id]);
        if (s && s.runner.clicks > f.credits) sum += adapt({ ...s, runner: { ...s.runner, clicks: s.runner.clicks - f.credits, credits: s.runner.credits + f.credits } }, [f.id], allow)?.pts ?? 0;
        if (sum + 3 * (7 - k) < 8) break;
      }
    } catch (e) { if (!(e instanceof Over)) throw e; }
    if (sum / 8 >= 1) return { line: f.line, pts: +(sum / 8).toFixed(2), credits: f.credits, id: f.id, prep };
  }
  return null;
}

/** One row a Runner turn: the steals there with the real cards (`found`) and on the Runner's guess (`fair`), by the tools allowed. */
export function analyse(g: any, max: number, emit: (row: any) => void): void {
  const TOOLS = ['I', 'M', 'D', 'O', 'F'];
  for (const { at, i, states } of turns(g)) {
    const t0 = performance.now();
    const remotes = Object.values(at.corp.servers).filter(v => v.isRemote && v.root.some(isAgenda)).map(v => v.id);
    const facedown = Object.values(at.corp.servers).filter(v => v.isRemote && v.root.length).map(v => v.id);
    const hqPts = at.corp.hq.filter(isAgenda).reduce((n, c) => n + points(c), 0) / Math.max(1, at.corp.hq.length);
    let stole = 0, ranHq = false;
    for (let j = i; j < g.moves.length && states[j].turnNumber === at.turnNumber && states[j].activePlayer === 'runner'; j++) {
      const srv = states[j].activeRun?.server;
      if (srv && at.corp.servers[srv]?.isRemote) stole += states[j + 1].runner.score - states[j].runner.score;
      if ((g.moves[j].type === 'INITIATE_RUN' && g.moves[j].targetServerId === 'hq') || srv === 'hq') ranHq = true;
    }
    const row: any = { seed: g.seed, corp: g.corp, win: g.win === 'runner', turn: at.turnNumber, i, credits: at.runner.credits, grip: at.runner.grip.length, remotes: remotes.length, hqPts: +hqPts.toFixed(2), stole, ranHq, corpPts: at.corp.score, runnerPts: at.runner.score, horizon: remotes.some(id => at.corp.servers[id].ice.some(c => cardDef(c).title === 'Event Horizon')), found: {}, fair: {} };
    const ask = (key: string, ids: string[], allow: string) => { const f = find(at, ids, allow, max); row.found[key] = f && f !== 'budget' ? { line: f.line, tools: f.tools, pts: +f.pts.toFixed(2) } : f; return !!f && f !== 'budget'; };
    const guessed = (key: string, ids: string[], allow: string) => { const f = fair(at, ids, allow, max); row.fair[key] = f && { line: f.line, pts: f.pts, credits: f.credits, id: f.id }; return !!f; };
    const ladder = (go: typeof ask, pre: string, ids: string[]) => { if (go(pre + 'base', ids, '')) return; let any = false; for (const t of TOOLS) any = go(pre + t, ids, t) || any; if (!any) go(pre + 'all', ids, TOOLS.join('')); };
    if (!stole && remotes.length) ladder(ask, '', remotes);
    if (!stole && facedown.length) ladder(guessed, '', facedown);
    if (!ranHq && hqPts >= 1) ladder(ask, 'hq', ['hq']);
    if (!ranHq) ladder(guessed, 'hq', ['hq']);
    row.ms = Math.round(performance.now() - t0);
    emit(row);
  }
}
if (import.meta.main) {
  const [k0, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const games = readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)).sort((a, b) => a.seed - b.seed);
  games.filter((_, i) => i % of === k0).forEach(g => analyse(g, Number(process.env.BUDGET ?? 600), row => appendFileSync(process.env.OUT!, JSON.stringify(row) + '\n')));
}
