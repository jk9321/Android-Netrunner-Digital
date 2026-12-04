/**
 * Learned round 1 part 1, proof 5 (part1-brief.md section 3, red team M10): model pins, both directions. Boards from
 * played games (play mode, the pool's deals), each asked again (fresh agent with the agent's fields, caches cleared, as
 * scripts/untangle/f171-lockstep.ts asks) under three table sets in training mode:
 *   base       four tables holding round-0's values (distinct ids), each a proxy counting reads by role
 *   active     base with active[other] moved (x3 log to the bounds, signs mixed; FACTOR=x): the deciding side's pick must stay identical
 *   published  base with published[other] moved the same way: at least one pick over the side's boards must move
 * A Corp board: other = runner; a Runner board: other = corp. Base also counts the decision's reads of active[other]
 * (must be 0: no table of the other side's own play is read) and of published[other] (the side modelling the other).
 * Kinds (f171-lockstep.ts kindOf): cWin (a Corp rez window on an approach: wantsStop, then chooseRez), cMain, cOther
 * (a Corp prompt), rMain, rRun, rOther (a Runner prompt); holdCacheStats / rezWalkStats count the hold questions and the
 * rez-model walks each ask made. Quotas: 10 Corp boards (3 rez windows through the rez model, 4 main phase with the
 * reply's samples, 3 prompts with hold counts), 10 Runner boards (6 main phase modelling the Corp, 2 run, 2 prompts).
 * A scan of every Runner board in five games (SCAN=1 SCAN_EVERY=1 SCAN_SIDE=runner DEALS=1001,1211,4461,6031,7451):
 * the Runner reads published.corp only in main-phase decisions of some pairings (deal 4461), never in a run or a prompt.
 *
 *   npx vite-node scripts/learn/proofs/pins.ts [DEALS=a,b]   (local: about 10 minutes)
 */
import { createInitialGameState, type SideCode } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent, GameRunner } from '../../../src/ai';
import { activePrompt, wantsStop, type GameAction } from '../../../src/core';
import { rezCandidates } from '../../../src/ai/playout';
import { setTables } from '../../../src/ai/pricing';
import { makeTable, type Table } from '../../../src/ai/params';
import { holdCacheStats } from '../../../src/ai/corp/hold';
import { rezWalkStats } from '../../../src/ai/rezModel';
import { aiCacheClears } from '../../cache-clears';
import { valueLoops } from '../../../src/ai/valueModel';
import { argsOf, copyFields, moved, out, pickKey, poolDeals, recordAsks, snapshot, type Asked } from './common';

const dealArg = argsOf().find(a => a.startsWith('DEALS='))?.slice(6);
const pool = poolDeals();
const deals = dealArg ? dealArg.split(',').map(s => pool.find(d => d.seed === Number(s))!) : [pool[0], pool.find(d => d.seed === 4461)!, pool[345]];
const other = (s: SideCode): SideCode => (s === 'corp' ? 'runner' : 'corp');
type Role = 'activeCorp' | 'activeRunner' | 'publishedCorp' | 'publishedRunner';
const reads: Record<Role, number> = { activeCorp: 0, activeRunner: 0, publishedCorp: 0, publishedRunner: 0 };
const counting = (role: Role, changes: Record<string, number> = {}): Table => {
  const t = makeTable(changes);
  return { id: t.id, values: new Proxy(t.values as number[], { get: (tg, k, r) => ((typeof k === 'string' && /^\d+$/.test(k) && reads[role]++), Reflect.get(tg, k, r)) }) };
};
const strong = moved(Number(process.env.FACTOR ?? 3), 4242);
type SetName = 'base' | 'active' | 'published';
function tablesFor(name: SetName, side: SideCode) {
  const o = other(side);
  const role = (kind: 'active' | 'published', s: SideCode) => `${kind}${s === 'corp' ? 'Corp' : 'Runner'}` as Role;
  const t = (kind: 'active' | 'published', s: SideCode) => counting(role(kind, s), name === kind && s === o ? strong : {});
  return { active: { corp: t('active', 'corp'), runner: t('active', 'runner') }, published: { corp: t('published', 'corp'), runner: t('published', 'runner') } };
}
function ask(b: Asked, name: SetName) {
  for (const clear of Object.values(aiCacheClears)) clear();
  valueLoops.clear();
  setTables(tablesFor(name, b.side));
  for (const k of Object.keys(reads) as Role[]) reads[k] = 0;
  const hold0 = holdCacheStats.asked;
  rezWalkStats.on = true;
  const rez0 = rezWalkStats.asked;
  try {
    const agent = copyFields(b.fields, createAgent(b.side, 'normal'));
    const s2 = structuredClone(b.state);
    let a: GameAction | null;
    if ((b as Win).window) {
      // A Corp rez window (f171-lockstep.ts ask): stop or not, then the rez pick
      const w = s2.priority!;
      a = wantsStop(s2, b.side, w) && (w.step === 'approach_ice' || w.step === 'approach_server') ? (agent.chooseRez?.(s2, rezCandidates(s2, w.step)) ?? null) : null;
      a ??= { type: 'PASS', player: b.side } as GameAction;
    } else a = agent.chooseAction(s2);
    const pick = pickKey(a);
    return { pick, reads: { ...reads }, holds: holdCacheStats.asked - hold0, rezWalks: rezWalkStats.asked - rez0 };
  } finally {
    setTables(null);
  }
}
type Win = Asked & { window?: boolean; seed?: number };
const kindOf = (b: Win): string => {
  const s = b.state;
  if (b.window) return 'cWin';
  const prompt = activePrompt(s);
  if (b.side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !prompt && !s.turnStep ? 'cMain' : 'cOther';
  if (prompt) return 'rOther';
  return s.activeRun ? 'rRun' : 'rMain';
};

const boards: Asked[] = [];
for (const d of deals) {
  const asked: Asked[] = [];
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  recordAsks(agents, asked);
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), agents);
  const wins: Win[] = [];
  for (let step = 0; step < 4000 && !g.state.winner; step++) {
    const s = g.state;
    // A Corp rez window on an approach (GameRunner.step's window: the side not taking its turn holds priority)
    const w = s.priority;
    if (s.pendingPrompts.length === 0 && w && w.holder === 'corp' && s.activePlayer === 'runner' && (w.step === 'approach_ice' || w.step === 'approach_server'))
      wins.push({ n: -1, state: structuredClone(s), side: 'corp', fields: snapshot(agents.corp), pick: '', window: true, seed: d.seed });
    if (!g.step()) break;
  }
  boards.push(...asked.map(a => ({ ...a, seed: d.seed }) as Asked), ...wins);
}
// Spread over each game: every 4th board of a kind, until the quotas are met
const quota: Record<string, number> = { cWin: 3, cMain: 4, cOther: 3, rMain: 6, rRun: 2, rOther: 2 };
const taken: Record<string, number> = {};
const seen: Record<string, number> = {};
const rows: Record<string, unknown>[] = [];
for (const b of boards) {
  const k = kindOf(b);
  seen[k] = (seen[k] ?? 0) + 1;
  if (!process.env.SCAN && ((taken[k] ?? 0) >= (quota[k] ?? 0) || seen[k] % 4 !== 1)) continue;
  if (process.env.SCAN && (seen[k] % Number(process.env.SCAN_EVERY ?? 9) !== Math.min(1, Number(process.env.SCAN_EVERY ?? 9) - 1) || (process.env.SCAN_SIDE && process.env.SCAN_SIDE !== b.side))) continue;
  const base = ask(b, 'base');
  const o0 = other(b.side) === 'corp' ? 'publishedCorp' : 'publishedRunner';
  if (process.env.SCAN) {
    const moves = process.env.SCAN_MOVE && base.reads[o0] > 0 ? { publishedMoved: ask(b, 'published').pick !== base.pick } : {};
    out({ kind: 'scan', k, seed: (b as Win).seed, n: b.n, T: b.state.turnNumber, holds: base.holds, rezWalks: base.rezWalks, published: base.reads[o0], activeOther: base.reads[o0.replace('published', 'active') as Role], ...moves });
    continue;
  }
  // A rez window through the rez model, a Corp main phase with the reply's samples (published.runner read), a Corp prompt
  // with a hold count, a Runner main phase modelling the Corp (published.corp read); Runner runs and prompts as they come
  if (k === 'cWin' && base.rezWalks === 0) continue;
  if ((k === 'cMain' || k === 'rMain') && base.reads[o0] === 0) continue;
  if (k === 'cOther' && base.holds === 0) continue;
  taken[k] = (taken[k] ?? 0) + 1;
  const act = ask(b, 'active');
  const pub = ask(b, 'published');
  const o = other(b.side) === 'corp' ? 'Corp' : 'Runner';
  const row = { kind: k, seed: (b as Asked & { seed: number }).seed, n: b.n, T: b.state.turnNumber, side: b.side, holds: base.holds, rezWalks: base.rezWalks, readsActiveOther: base.reads[`active${o}` as Role], readsPublishedOther: base.reads[`published${o}` as Role], game: (b as Win).window ? null : b.pick === base.pick, activeSame: act.pick === base.pick, publishedMoved: pub.pick !== base.pick, base: base.pick.slice(0, 120), published: pub.pick.slice(0, 120) };
  rows.push(row);
  out({ kind: 'pin', ...row });
}
const by = (side: SideCode) => rows.filter(r => r.side === side);
for (const side of ['corp', 'runner'] as const) {
  const r = by(side);
  out({ kind: 'summary', side, boards: r.length, kinds: Object.fromEntries(Object.keys(quota).map(k => [k, r.filter(x => x.kind === k).length])), activeOtherReads: r.reduce((n, x) => n + (x.readsActiveOther as number), 0), activeChanged: r.filter(x => !x.activeSame).length, publishedMoved: r.filter(x => x.publishedMoved).length, holdBoards: r.filter(x => (x.holds as number) > 0).length, rezWalkBoards: r.filter(x => (x.rezWalks as number) > 0).length, gameDiffers: r.filter(x => x.game === false).length });
}
out({ kind: 'seen', seen });
