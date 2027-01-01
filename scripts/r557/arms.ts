/**
 * R-557: the search-card deck plan against the 12 open Corp lists, several games a deal. Arms:
 *   base   today's Runner (src/ as it is, every switch off)
 *   ctrl   the same from a second copy of the tree, for time (RULE-SCRIPT-RULES)
 *   mid    Umbrella: strike; Emerald: use + fetch (Magdalene's discard is part of use)
 *   strike strike alone
 *   nohold use, fetch, strike: whole less it is what the hold rule adds
 *   whole  use, fetch, strike, hold
 *   guess  whole, with a guessed facedown ice counted as seen (Emerald's second form)
 * Every arm but base plays on its own copy of src/, made here, so no cache or switch is shared. The Corp is base's in every arm.
 * One JSON line a deal; a game that stopped without a winner has done 0 and win null: count it apart, never as a loss. Measurement only.
 *   ARGS="deck=umbrella from=86000000 per=120" SHARD=0/256 bun scripts/r557/arms.ts     n=<deals>, only=base,mid,whole, moves=1
 *   turns=whole,guess (with base and those arms): in each deal's base game, the first two Runner turns the arm plays another way are
 *     played 4 times by each, R&D, HQ and the stack reordered, through the Corp's next turn to the Runner's next turn start.
 *   deck=others only=beta,base,whole beta=<sha>: the open Runner lists the plan is not for; every arm must play beta's game.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deckId = { umbrella: 'std-umbrella-supremacy', emerald: 'std-the-emerald-tablet' }[arg('deck', 'umbrella')] ?? arg('deck', 'umbrella');
const from = Number(arg('from', '86000000')), per = Number(arg('per', '120')), n = Number(arg('n', String(12 * per))), some = arg('only', 'base,mid,whole').split(',');
const ON: Record<string, string[]> = { base: [], ctrl: [], mid: deckId === 'std-umbrella-supremacy' ? ['strike'] : ['use', 'fetch'], strike: ['strike'], nohold: ['use', 'fetch', 'strike'], whole: ['use', 'fetch', 'strike', 'hold'], guess: ['use', 'fetch', 'strike', 'hold', 'guess'], beta: [] };

const root = process.cwd();
/** A copy of src/ for one arm, made once even with several processes on one machine. */
const copyOf = (arm: string): string => {
  const at = `src-${arm}`, to = join(root, at);
  if (!existsSync(to)) {
    const own = `${to}.${process.pid}`;
    if (arm === 'beta') {
      const sha = arg('beta', '');
      if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('beta=<full sha> is missing');
      // Four processes start at once on a runner and git lets one fetch at a time
      for (let go = 0; ; go++) {
        try { execSync(`git cat-file -e ${sha}^{tree} 2>/dev/null || git fetch --depth=1 origin ${sha}`); break; } catch (e) { if (go === 20) throw e; execSync('sleep 3'); }
      }
      mkdirSync(own, { recursive: true });
      execSync(`git archive ${sha} src | tar -x --strip-components=1 -C ${own}`);
    } else cpSync(join(root, 'src'), own, { recursive: true });
    try { renameSync(own, to); } catch { rmSync(own, { recursive: true, force: true }); }
  }
  return at;
};
// In this order: the engine's index first (its modules register with each other as they load)
const load = async (at: string): Promise<any> => {
  const got: any = {};
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool', plan: 'ai/testPlan', hold: 'ai/hold', legal: 'core/engine/legalActions', rng: 'core/rng' })) if (at !== 'src-beta' || (name !== 'plan' && name !== 'hold')) got[name] = await import(join(root, at, `${m}.ts`));
  return got;
};
const B = await load('src');
const T: Record<string, any> = { base: B };
for (const a of some) if (a !== 'base') T[a] = await load(copyOf(a));
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const corps = B.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'corp' && !HELD.includes(d.id)), open = B.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'runner' && !['std-umbrella-supremacy', 'std-the-emerald-tablet', 'std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami'].includes(d.id));
const deckOf = (x: number): any => (deckId === 'others' ? open[x % open.length] : B.pool.STANDARD_POOL_DECKS.find((d: any) => d.id === deckId));

/** An arm's Runner, its pieces on while it decides. The state is copied: what is legal is cached by state. */
export function runnerOf(arm: string, t: any): any {
  const a = t.ai.createAgent('runner', 'normal'), st = { turnsHeld: 0 };
  if (!ON[arm].length) return { side: 'runner', agent: a, st, chooseOffTurn: (s: any) => a.chooseOffTurn(s), chooseAction: (s: any) => a.chooseAction(s) };
  const held = ON[arm].includes('hold');
  const on = <X>(what: () => X): X => {
    for (const p of ON[arm]) t.plan.testPlan[p] = true;
    if (held) t.legal.ruledOut.is = t.hold.barred;
    try { return what(); } finally { for (const p of ON[arm]) t.plan.testPlan[p] = false; t.legal.ruledOut.is = undefined; }
  };
  t.hold.hold.turns = new Set();
  return { side: 'runner', agent: a, get st() { return { turnsHeld: t.hold.hold.turns.size }; }, chooseOffTurn: (s: any) => on(() => a.chooseOffTurn({ ...s })), chooseAction: (s: any) => on(() => a.chooseAction({ ...s })) };
}

interface Start { s: any; known: Map<string, any> }
/** The turn from `at` by one arm; with `on`, through the Corp's turn to the Runner's next. `go`: which reorder of the cards nobody sees (0: as they lie). */
function turnOf(arm: string, at: Start, go: number, on: boolean): any {
  const C = B.core, s: any = structuredClone(at.s), agent = runnerOf(arm, T[arm]);
  if (go) {
    const rng = B.rng.createRng(s.rng.seed + 7919 * go), marked = new Set([...(s.corp.rdKnownToRunner ?? []), ...(s.corp.rdKnownToCorp ?? [])].map((e: any) => e.id ?? e));
    const loose = s.corp.rd.flatMap((c: any, i: number) => (marked.has(c.instanceId) ? [] : [i])), cards = B.rng.shuffleInPlace(rng, loose.map((i: number) => s.corp.rd[i]));
    loose.forEach((i: number, j: number) => (s.corp.rd[i] = cards[j]));
    B.rng.shuffleInPlace(rng, s.corp.hq); B.rng.shuffleInPlace(rng, s.runner.stack);
    s.rng = rng; s.id += `-r${go}`;
  }
  agent.agent.memory = new Map(at.known);
  const g = new B.playout.GameRunner(s, { corp: B.ai.createAgent('corp', 'normal'), runner: agent }), t = s.turnNumber, did: string[] = [], name = (x: any, id: any): string => { const c = typeof id === 'string' && C.findCardAnywhere(x, id); return c ? C.cardDef(c).title : String(id ?? ''); };
  let end: any = null;
  for (let i = 0; i < 3000 && !g.state.winner; i++) {
    const b: any = g.state;
    if (b.activePlayer === 'corp' && !end) { end = { hand: b.runner.grip.length, tags: b.runner.tags, cr: b.runner.credits, rp: b.runner.score }; if (!on) break; }
    if (b.activePlayer === 'runner' && b.turnNumber !== t) break;
    if (!g.step()) break;
    const m: any = g.last;
    if (!['CONTINUE_RUN', 'PASS'].includes(m.type)) did.push(`${m.player === 'corp' ? 'C:' : ''}${m.type} ${m.cardInstanceId ? name(b, m.cardInstanceId) : m.targetServerId ?? (m.choice?.cardInstanceIds?.map((z: any) => name(b, z)).join('+') ?? name(b, m.choice?.optionId))}`);
  }
  return { dead: /flatline/i.test((g.state as any).winReason ?? '') ? 1 : 0, rp: (g.state as any).runner.score - at.s.runner.score, cp: (g.state as any).corp.score - at.s.corp.score, end, did };
}
/** The first two turns of a base game the whole plan plays another way, each played 4 times by both. */
function changedTurns(starts: Start[], arm: string): any[] {
  const out: any[] = [];
  for (const at of starts) {
    if (out.length === 2) break;
    const b = turnOf('base', at, 0, false), w = turnOf(arm, at, 0, false);
    if (JSON.stringify(b.did) === JSON.stringify(w.did)) continue;
    const tries = [1, 2, 3, 4].map(go => ({ base: turnOf('base', at, go, true), whole: turnOf(arm, at, go, true) }));
    out.push({ t: at.s.turnNumber, cr: at.s.runner.credits, tags: at.s.runner.tags, hand: at.s.runner.grip.map((c: any) => B.core.cardDef(c).title), as: { base: b.did, whole: w.did }, tries });
  }
  return out;
}

/** What killed a flatlined Runner, as the log's last damage line says it: the kind (net, meat, core) and the card; 'hand size' where core damage left no hand (rules 1.7.2b). `left` beside it is the Runner as its last finished turn left it. */
function killerOf(s: any): { kind: string; by: string } {
  const lines: string[] = s.log.map((l: any) => l.message), at = lines.findLastIndex(x => x.includes('the Runner was flatlined'));
  const hit = lines.slice(at, at + 3).map(x => /(?:did|suffered) \d+ (net|meat|core) damage/.exec(x)?.[1]).find(Boolean);
  return { kind: hit ?? 'hand size', by: /\(([^()]*(?:\([^()]*\))?[^()]*)\)\.?$/.exec(lines[at] ?? '')?.[1] ?? '' };
}

/**
 * Every program Muse brings in one game: the turn, how Muse went down (click, over = a last click over hand size, run,
 * discard, spare = the discard with another Muse left in the hand, other = fetched by another card), `at` the turn it first broke an ice or was passed on
 * (null: never; in time is at <= t + 1; counted only with `ice`, a breaker or a trojan: Fermenter, Coalescence and the like have no use on an ice), and for a run `got`: 1 where that run was successful.
 */
function museRows(): { rows: any[]; see(b: any, m: any, s: any): void } {
  const C = B.core, rows: any[] = [], live = new Map<string, any>(), MUSE = '34091';
  const codeOf = (x: any, id: any): string => (typeof id === 'string' ? (C.findCardAnywhere(x, id)?.cardCode ?? '') : '');
  let how = '', inRun: any[] = [];
  return { rows, see(b, m, s) {
    const p: any = C.activePrompt(b);
    if (m.type === 'INSTALL_CARD' && codeOf(b, m.cardInstanceId) === MUSE) how = b.runner.clicks === 1 && b.runner.grip.length > 5 ? 'over' : 'click';
    if (p?.source?.cardCode === '35024' && m.choice?.cardInstanceIds?.some((i: string) => codeOf(b, i) === MUSE)) how = b.runner.grip.some((c: any) => c.cardCode === MUSE) ? 'spare' : 'discard';
    if (p?.source?.cardCode === MUSE) {
      const had = new Set(b.runner.rig.programs.map((q: any) => q.instanceId));
      for (const q of s.runner.rig.programs) {
        if (had.has(q.instanceId) || q.cardCode === MUSE) continue;
        const row: any = { t: b.turnNumber, p: C.cardDef(q).title, how: b.activeRun ? 'run' : how || 'other', at: null, trojan: C.hasKeyword(q, 'trojan'), ice: C.hasKeyword(q, 'trojan') || C.hasKeyword(q, 'icebreaker') };
        how = '';
        rows.push(row); live.set(q.instanceId, row);
        if (b.activeRun) inRun.push(row);
      }
    }
    if (b.activeRun && !s.activeRun) { for (const row of inRun) row.got = s.runsThisTurn.at(-1)?.successful || s.winner === 'runner' ? 1 : 0; inRun = []; }
    const e = b.activeRun?.encounter, broke = /BREAK/.test(m.type);
    for (const [id, row] of e || broke ? live : []) {
      const q = [...s.runner.rig.programs, ...b.runner.rig.programs].find((c: any) => c.instanceId === id);
      if (!q || row.at !== null) { live.delete(id); continue; }
      if ((broke && (m.breakerInstanceId ?? m.cardInstanceId) === id) || (row.trojan && e && q.hostedOnId === e.iceId && s.activeRun && s.activeRun.encounter?.iceId !== e.iceId)) row.at = b.turnNumber;
    }
  } };
}

function play(arm: string, seed: number, corp: any, deck: any, starts?: Start[]): any {
  const t = T[arm], C = B.core, agent = runnerOf(arm, t), ms = { runner: 0, max: 0 };
  const timed = (w: () => any): any => { const t0 = performance.now(), x = w(), d = performance.now() - t0; ms.runner += d; ms.max = Math.max(ms.max, d); return x; };
  const t0 = performance.now();
  const g = new B.playout.GameRunner({ ...C.createInitialGameState(B.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } }, { corp: B.ai.createAgent('corp', 'normal'), runner: { side: 'runner', chooseOffTurn: (s: any) => timed(() => agent.chooseOffTurn(s)), chooseAction: (s: any) => timed(() => agent.chooseAction(s)) } });
  const moves: any[] = [];
  const muses = museRows();
  let left: any = null;
  let turn = -1;
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    const b: any = g.state;
    if (starts && b.activePlayer === 'runner' && b.turnNumber !== turn && !b.activeRun && !C.activePrompt(b) && b.runner.clicks > 0) { turn = b.turnNumber; agent.agent.observe(b); starts.push({ s: b, known: new Map(agent.agent.memory) }); }
    if (!g.step()) break;
    moves.push(g.last);
    muses.see(b, g.last, g.state);
    const a: any = g.state;
    if (b.activePlayer === 'runner' && a.activePlayer === 'corp') left = { t: b.turnNumber, tags: a.runner.tags, hand: a.runner.grip.length, cr: a.runner.credits };
  }
  const s: any = g.state, search = (c: any): boolean => ['Muse', 'Self-modifying Code', 'Simulchip'].includes(C.cardDef(c).title);
  return { done: s.winner ? 1 : 0, win: s.winner ? (s.winner === 'runner' ? 1 : 0) : null, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, ...(/flatline/i.test(s.winReason ?? '') ? { killed: { ...killerOf(s), t: s.turnNumber, own: s.activePlayer === 'runner' ? 1 : 0, left } } : {}), rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, hand: s.runner.grip.filter(search).map((c: any) => C.cardDef(c).title), ...agent.st, muse: muses.rows, ms: Math.round(performance.now() - t0), rms: Math.round(ms.runner), max: Math.round(ms.max), moves };
}
for (let x = k; x < n; x += of) {
  const seed = from + x, corp = corps[x % corps.length], deck = deckOf(x), got: any = {}, starts: Start[] = [];
  for (let i = 0; i < some.length; i++) { const a = some[(x + i) % some.length]; got[a] = play(a, seed, corp, deck, a === 'base' && arg('turns', '') ? starts : undefined); }
  const base = got.base && JSON.stringify(got.base.moves), keep = !!arg('moves', '');
  console.log(JSON.stringify({ seed, corp: corp.id, deck: deck.id, ...(starts.length ? { turns: Object.fromEntries(arg('turns', '').split(',').map(a => [a, changedTurns(starts, a)])) } : {}), ...Object.fromEntries(some.map(a => [a, { ...got[a], ...(base ? { same: JSON.stringify(got[a].moves) === base } : {}), moves: keep ? got[a].moves : undefined }])) }));
}
