/**
 * R-558: a jack-out that saves the next unseen ice's killing chance (walkWorth.ts endParts) against beta, whole games for harm.
 * Arms: base = beta=<full sha>'s src/, both sides; new = this tree's src/, both sides; corp = this tree's Corp against beta's Runner. 2,112 deals of the open lists (132
 * pairings x 16), then 372 with a held-back list (93 pairings x 4). One JSON line a deal; where an arm parts from base, the first changed
 * choice with its board's facts. `coarse`, `jack`: the walks over WALK_BUDGET (accessFires walkCoarse, walkJack). A game that stopped without a winner has done 0: count it apart, never as a loss.
 * at=, n=: the deals from at up to n. only=3,17,...: those deals alone (the ones a run lost to the job's time limit).
 *   ARGS="beta=<sha> from=89900000 n=2484" SHARD=0/256 bun scripts/r558/games.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '89900000')), n = Number(arg('n', '2484')), sha = arg('beta', ''), root = process.cwd(), OPEN = 2112;
if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('beta=<full sha> is missing');

/** Beta's src/, made once even with several processes on one machine (git lets one fetch at a time). */
function betaTree(): string {
  const to = join(root, 'src-beta');
  if (existsSync(to)) return to;
  for (let go = 0; ; go++) {
    try { execSync(`git cat-file -e ${sha}^{tree} 2>/dev/null || git fetch --depth=1 origin ${sha}`); break; } catch (e) { if (go === 20) throw e; execSync('sleep 3'); }
  }
  const own = `${to}.${process.pid}`;
  mkdirSync(own, { recursive: true });
  execSync(`git archive ${sha} src | tar -x --strip-components=1 -C ${own}`);
  try { renameSync(own, to); } catch { rmSync(own, { recursive: true, force: true }); }
  return to;
}
// In this order: the engine's index first (its modules register with each other as they load)
const load = async (at: string): Promise<any> => {
  const got: any = {};
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', fires: 'ai/accessPrices', decks: 'data/decks', pool: 'data/testDecks/standardPool' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const T: Record<string, any> = { base: await load(betaTree()), new: await load(join(root, 'src')) };
const C = T.new.core;
const SIDES: Record<string, { corp: any; runner: any }> = { base: { corp: T.base, runner: T.base }, new: { corp: T.new, runner: T.new }, corp: { corp: T.new, runner: T.base } };
for (const t of Object.values(T)) t.fires.accessFires.on = true;
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool', 'std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami'];
const pairs = T.new.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'corp').flatMap((c: any) => T.new.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'runner').map((u: any) => [c, u]));
const held = ([c, u]: any): boolean => HELD.includes(c.id) || HELD.includes(u.id);
const open = pairs.filter((p: any) => !held(p)), back = pairs.filter(held);
if (open.length !== 132 || back.length !== 93) throw new Error(`pairings ${open.length} open, ${back.length} held back`);

/** 1 when `m` rezzes ice. The reader refuses a run with no ice rezzed: an agent that is never asked (chooseRez) leaves every server open. */
const iceRezzed = (s: any, m: any): number => { const c = m?.type === 'REZ_CARD' && C.findCardAnywhere(s, m.cardInstanceId); return c && C.cardDef(c).type_code === 'ice' ? 1 : 0; };

function play(arm: string, seed: number, corp: any, deck: any): any {
  const t = SIDES[arm].runner, fired = (w: string): number => T.base.fires.accessFires[w] + T.new.fires.accessFires[w], was = { coarse: fired('walkCoarse'), jack: fired('walkJack') }, ms: any = { runner: 0, corp: 0, max: 0 };
  const agent = (side: 'corp' | 'runner'): any => {
    const a = SIDES[arm][side].ai.createAgent(side, 'normal'), timed = (w: () => any): any => { const t0 = performance.now(), x = w(), d = performance.now() - t0; ms[side] += d; if (side === 'runner') ms.max = Math.max(ms.max, d); return x; };
    return { side, chooseRez: (s: any, cards: any[]) => timed(() => a.chooseRez?.(s, cards) ?? null), chooseOffTurn: (s: any) => timed(() => a.chooseOffTurn?.(s) ?? null), chooseAction: (s: any) => timed(() => a.chooseAction(s)) };
  };
  const g = new t.playout.GameRunner({ ...t.core.createInitialGameState(t.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } }, { corp: agent('corp'), runner: agent('runner') });
  const moves: any[] = [];
  let ice = 0;
  for (let i = 0; i < 20000 && !g.state.winner; i++) { const at = g.state; if (!g.step()) break; moves.push(g.last); ice += iceRezzed(at, g.last); }
  const s: any = g.state;
  return { done: s.winner ? 1 : 0, win: s.winner ? (s.winner === 'runner' ? 1 : 0) : null, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ice, rms: Math.round(ms.runner), cms: Math.round(ms.corp), max: Math.round(ms.max), coarse: fired('walkCoarse') - was.coarse, jack: fired('walkJack') - was.jack, moves };
}
/** The first choice the two games make another way, on the board both share. */
function parted(seed: number, corp: any, deck: any, a: any[], b: any[]): any {
  let i = 0;
  while (JSON.stringify(a[i]) === JSON.stringify(b[i])) i++;
  let s: any = { ...C.createInitialGameState(T.new.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } };
  for (let j = 0; j < i; j++) s = C.executeAction(s, a[j]);
  const r = s.activeRun, title = (id: any): string => { const c = typeof id === 'string' && C.findCardAnywhere(s, id); return c ? C.cardDef(c).title : ''; };
  const say = (m: any): string => (m ? [m.player === 'corp' ? 'Corp' : '', m.type, title(m.cardInstanceId), m.targetServerId ?? '', m.choice ? JSON.stringify(m.choice).slice(0, 80) : ''].filter(Boolean).join(' ') : 'none');
  return { i, t: s.turnNumber, hand: s.runner.grip.length, cr: s.runner.credits, tags: s.runner.tags, score: [s.runner.score, s.corp.score], ...(r ? { run: r.server, phase: r.phase, pos: r.icePosition, ice: s.corp.servers[r.server].ice.map((c: any) => `${C.cardDef(c).title}${c.isRezzed ? '' : '?'}`) } : {}), base: say(a[i]), new: say(b[i]) };
}
const only = arg('only', ''), at = Number(arg('at', '0')), xs = only ? only.split(',').map(Number) : Array.from({ length: n - at }, (_, i) => at + i);
for (let y = k; y < xs.length; y += of) {
  const x = xs[y];
  const seed = from + x, [corp, deck] = x < OPEN ? open[x % 132] : back[(x - OPEN) % 93], got: any = {};
  const arms = ['base', 'new', 'corp'];
  for (let j = 0; j < 3; j++) { const arm = arms[(j + Math.floor(y / of)) % 3]; try { got[arm] = play(arm, seed, corp, deck); } catch (e) { got[arm] = { error: String(e).slice(0, 200), moves: [] }; } }
  const line: any = { x, seed, held: x < OPEN ? 0 : 1, corpDeck: corp.id, runnerDeck: deck.id };
  for (const arm of arms) { const { moves, ...rest } = got[arm]; line[arm] = rest; if (arm === 'base' || rest.error || got.base.error) continue; rest.same = JSON.stringify(moves) === JSON.stringify(got.base.moves); if (!rest.same) rest.first = parted(seed, corp, deck, got.base.moves, moves); }
  console.log(JSON.stringify(line));
}
