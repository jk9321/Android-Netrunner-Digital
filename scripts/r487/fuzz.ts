/**
 * R-487 attack, the sum: random boards with every card that matters known to the Runner (the rest of the Corp's cards are blanks),
 * the clock's reading against a full search of the Corp's next turn in the engine (Corp picks, Runner answers its own prompts best).
 *   SHARD=0/4 SECS=90 N=100000 bun scripts/r487/fuzz.ts
 */
import '../../src/ai';
import '../../srcbase/ai';
import { GameState, actingSide, cardDef, createCardInstance, executeAction, getCardDefinition, getLegalActions } from '../../src/core';
import { revealInHand } from '../../src/core/engine/helpers';
import { promptAnswers } from '../../src/ai/prompts';
import { flatlineOdds } from '../../src/ai/damageClock';
import { scoreOdds } from '../../src/ai/scoreChance';
import { flatlineOdds as flatBase } from '../../srcbase/ai/damageClock';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { inDecision as inBase } from '../../srcbase/ai/handValues';
import { asSide as asBase } from '../../srcbase/ai/pricing';
import { installCorpForTest, newGame, startRunnerTurn } from '../../tests/helpers';
type Any = any;
const [k, m] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const LIMIT = Number(process.env.SECS ?? '60') * 1000, only = process.env.ONLY;
const FUJII = '34040', AZEF = '33058', ORB = '30068', SAM = '30069', PHAT = '35051', DJUP = '33102', REAP = '33107', BLAD = '33041', MR = '35078', EOTL = '33125', NEURO = '30049', SLASH = '34057', MOON = '33042', HOLO = '34120', COHORT = '34108', SALVO = '34031', BLANK = '30073';
let x = 0; const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; }; const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
interface Spec { inst: [string, number][]; hqAg: string[]; up: [string, number][]; hq: string[]; arch: string[]; credits: number; rc: number; tags: number; ran: boolean; threat: boolean; grip: number }
export function build(b: Spec): GameState {
  const s = newGame(5); startRunnerTurn(s); s.corp.credits = b.credits;
  const known = [...b.hqAg, ...b.hq];
  while (s.corp.hq.length < known.length) s.corp.hq.push(createCardInstance(s, BLANK));
  s.corp.hq = s.corp.hq.map((c, i) => ({ ...c, cardCode: known[i] ?? BLANK }));
  revealInHand(s, 'corp', s.corp.hq.slice(0, known.length));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: BLANK }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  // Two rezzed ice on HQ: something to trash for Azef Protocol's cost
  for (let q = 0; q < 2; q++) s.corp.servers.hq.ice.push({ ...createCardInstance(s, BLANK), isRezzed: true, faceUp: true } as Any);
  let n = 0;
  const put = (code: string, o: Any, server?: string) => { const id = server ?? `remote-${++n}`; const c = installCorpForTest(s, code, id); Object.assign(s.corp.servers[id].root.find(q => q.instanceId === c)!, o); return id; };
  let grid: string | undefined;
  for (const [code, p] of b.up) { const id = put(code, { isRezzed: true, faceUp: true, tokens: { power: p } }); if (code === DJUP || code === HOLO) grid ??= id; }
  b.inst.forEach(([code, adv], i) => put(code, { advancementCounters: adv, runnerKnows: true }, i === 0 ? grid : undefined));
  (s.corp as Any).remoteCounter = Math.max(n, (s.corp as Any).remoteCounter ?? 0) + 1;
  for (const a of b.arch) s.corp.archives.faceDown.push(createCardInstance(s, a));
  s.runner.credits = b.rc; s.runner.tags = b.tags; s.runner.clicks = 0; s.runner.grip.length = Math.min(b.grip, s.runner.grip.length);
  while (s.runner.grip.length < b.grip) s.runner.grip.push(createCardInstance(s, '30001'));
  if (b.ran) s.runsThisTurn = [{ server: 'hq', successful: true } as Any]; else s.runsThisTurn = [];
  if (b.threat) s.corp.score = 4;
  (s as Any).stops = { corp: 'ai', runner: 'ai' };
  return structuredClone(s);
}
const ACT = new Set(['ADVANCE_CARD', 'SCORE_AGENDA', 'PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'REZ_CARD', 'GAIN_CREDIT']);
/** Whether the Corp can kill in its next turn: every line of actions that can matter. */
export function canKill(from: GameState, anyWin = false, budget = 20000): { dead: boolean | null; line: string[] } {
  let left = budget; const seen = new Map<string, boolean>(); const line: string[] = [];
  const turn = from.turnNumber;
  const key = (s: GameState) => { const { log, history, ...r } = s as Any; void log; void history; return JSON.stringify(r); };
  const go = (s: GameState): boolean => {
    if (s.winner) return s.winner === 'corp' && (anyWin || /flatline/i.test(s.winReason ?? ''));
    if (left-- < 0) throw new Error('budget');
    if (s.activePlayer === 'runner' && s.turnNumber !== turn) return false;
    const h = key(s); const was = seen.get(h); if (was !== undefined) return was; seen.set(h, false);
    const side = actingSide(s); if (!side) return false;
    let out = false;
    if (s.pendingPrompts.length) {
      const as = promptAnswers(s, side).length ? getLegalActions(s, side).filter(a => a.type === 'RESOLVE_PROMPT') : [];
      const use = as.length ? as : promptAnswers(s, side);
      if (side === 'corp') { for (const a of use) { line.push(JSON.stringify((a as Any).choice)); if (go(executeAction(s, a))) { out = true; break; } line.pop(); } }
      else { out = use.length > 0; for (const a of use) { line.push('R:' + JSON.stringify((a as Any).choice)); if (!go(executeAction(s, a))) { line.pop(); out = false; break; } } }
    } else if (side === 'runner') { const p = getLegalActions(s, 'runner').find(a => a.type === 'PASS' ) ?? getLegalActions(s, 'runner').find(a => a.type === 'END_TURN'); if (!p) return false; out = go(executeAction(s, p)); }
    else {
      const L = (getLegalActions(s, 'corp') as Any[]).filter(a => a.type === 'PASS' || a.type === 'START_TURN' || ACT.has(a.type) || (a.type === 'INSTALL_CARD' && a.asNewRemote && cardDef(s.corp.hq.find(c => c.instanceId === a.cardInstanceId)!).type_code === 'agenda'));
      L.sort((a, b) => ['SCORE_AGENDA', 'PLAY_OPERATION_OR_EVENT', 'ADVANCE_CARD', 'USE_ABILITY', 'INSTALL_CARD', 'REZ_CARD', 'PASS', 'START_TURN', 'GAIN_CREDIT'].indexOf(a.type) - ['SCORE_AGENDA', 'PLAY_OPERATION_OR_EVENT', 'ADVANCE_CARD', 'USE_ABILITY', 'INSTALL_CARD', 'REZ_CARD', 'PASS', 'START_TURN', 'GAIN_CREDIT'].indexOf(b.type));
      for (const a of L) { line.push(a.type); let t; try { t = executeAction(s, a); } catch { line.pop(); continue; } if (go(t)) { out = true; break; } line.pop(); }
    }
    seen.set(h, out); return out;
  };
  try { const end = (getLegalActions(from, 'runner') as Any[]).find(a => a.type === 'END_TURN'); return { dead: go(executeAction(from, end)), line }; } catch (e) { if ((e as Error).message !== 'budget') throw e; return { dead: null, line }; }
}
export const readings = (s: GameState, g: number) => ({ now: asSide('runner', () => inDecision(s, 'runner', () => flatlineOdds(s, g, true))), old: asBase('runner', () => inBase(s, 'runner', () => flatBase(s, g, true))), score: asSide('runner', () => inDecision(s, 'runner', () => scoreOdds(s, g))) });
const nameOf = (c: string) => getCardDefinition(c).title.split(':')[0];
export const say = (b: Spec) => `Corp ${b.credits}c${b.threat ? ' threat4' : ''}; installed known ${b.inst.map(([c, a]) => `${nameOf(c)}(${a})`).join(', ') || '-'}; open ${b.up.map(([c, p]) => `${nameOf(c)}${p ? `(${p})` : ''}`).join(', ') || '-'}; HQ known ${[...b.hqAg, ...b.hq].map(nameOf).join(', ') || '-'}${b.arch.length ? '; Archives down ' + b.arch.map(nameOf).join(', ') : ''}; Runner grip ${b.grip} ${b.rc}c tags ${b.tags} ${b.ran ? 'ran' : ''}`;
if (import.meta.main) {
  const t0 = Date.now(); let n = 0, dead = 0, skip = 0; const bad = { missed: 0, false_: 0, oldMissed: 0, oldFalse: 0 }; const ex: string[] = [];
  for (let i = k; Date.now() - t0 < LIMIT; i += m) {
    x = (i * 2654435761) >>> 0; rnd(); rnd();
    const ag = () => pick([FUJII, FUJII, AZEF, ORB, SAM]);
    const inst: [string, number][] = rnd() < 0.8 ? [[ag(), Math.floor(rnd() * 5)]] : []; if (rnd() < 0.15) inst.push([ag(), Math.floor(rnd() * 5)]);
    const pool = (process.env.POOL ?? 'phat,djup,reap,blad,mr,eotl,neuro,slash').split(',');
    const all: Record<string, () => void> = { phat: () => up.push([PHAT, Math.floor(rnd() * 3)]), djup: () => up.push([DJUP, 0]), reap: () => up.push([REAP, 0]), blad: () => up.push([BLAD, 0]), mr: () => hq.push(MR), eotl: () => hq.push(EOTL), neuro: () => hq.push(NEURO), slash: () => hqAg.push(SLASH), moon: () => up.push([MOON, 0]), holo: () => up.push([HOLO, 0]), cohort: () => up.push([COHORT, 0]), salvo: () => {} };
    const up: [string, number][] = [], hq: string[] = [], hqAg: string[] = [];
    if (rnd() < 0.25) hqAg.push(ag());
    const j = 1 + Math.floor(rnd() * 3); for (let q = 0; q < j; q++) all[pick(pool)]();
    if (hq.length + hqAg.length > 4) continue;
    const b: Spec = { inst, hqAg, up, hq, arch: process.env.ARCH && rnd() < 0.5 ? [ag()] : [], credits: Math.floor(rnd() * 12), rc: pick([0, 2, 5, 8, 12]), tags: pick([0, 0, 1, 2]), ran: rnd() < 0.7, threat: rnd() < 0.7, grip: 0 };
    // The grip next to where the reading changes: the biggest grip read as dead, and one more; and the truth's own edge
    const s0 = build(b); const cut = [0, 1, 2, 3, 4, 5].filter(g => readings(s0, g).now > 0.5).length;
    for (const g of new Set([Math.max(0, cut - 1), Math.min(5, cut)])) {
      const c = { ...b, grip: g }, s = build(c), r = readings(s, g), t = canKill(s);
      if (t.dead === null) { skip++; continue; }
      n++; if (t.dead) dead++;
      if (t.dead && r.old < 0.1) bad.oldMissed++; const win = t.dead || (r.now > 0.5 || r.old > 0.5 ? canKill(s, true).dead : true); if (!win && r.old > 0.5) bad.oldFalse++;
      if (t.dead && r.now < 0.1) { bad.missed++; ex.push(`MISSED now ${r.now.toFixed(2)} old ${r.old.toFixed(2)} score ${r.score.toFixed(2)} | ${say(c)} | ${t.line.join(' ')}`); }
      if (!win && r.now > 0.5) { bad.false_++; ex.push(`FALSE now ${r.now.toFixed(2)} old ${r.old.toFixed(2)} score ${r.score.toFixed(2)} | ${say(c)}`); }
    }
  }
  console.log(JSON.stringify({ boards: n, dead, skip, ...bad })); for (const e of ex) console.log(e);
}
