/**
 * R-580: points below 0 priced (valueModel.ts pointValue) against beta, whole games: report #161's Corp list (3 Nightmare Archive) v the 11 open Runner lists.
 * Arms: base = beta=<full sha>'s src/, both sides; both = this tree's src/, both sides; corp = this tree's Corp against beta's Runner. One JSON line a deal;
 * `low`: the lowest score each side had [Runner, Corp]; where an arm parts from base, the first changed choice with its board's facts.
 * A game that stopped without a winner has done 0: count it apart, never as a loss. at=, n=: the deals from at up to n. only=3,17,...: those deals alone.
 *   ARGS="beta=<sha> from=93100000 n=1001" SHARD=0/256 bun scripts/r580/games.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '93100000')), n = Number(arg('n', '1001')), sha = arg('beta', ''), root = process.cwd();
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
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const T: Record<string, any> = { base: await load(betaTree()), new: await load(join(root, 'src')) };
const C = T.new.core;
const SIDES: Record<string, { corp: any; runner: any }> = { base: { corp: T.base, runner: T.base }, both: { corp: T.new, runner: T.new }, corp: { corp: T.new, runner: T.base } };
const HELD = ['std-a-perfect-flag', 'std-twink-by-the-pool', 'std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami'];
const open = T.new.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'runner' && !HELD.includes(d.id));
if (open.length !== 11) throw new Error(`${open.length} open Runner lists`);
const corp = JSON.parse(readFileSync(join(root, 'tests/fixtures/human-games/report-161.json'), 'utf8')).config.corpDeck;
if (corp.cards['Nightmare Archive'] !== 3) throw new Error("not report #161's Corp list");

/** 1 when `m` rezzes ice. The reader refuses a run with no ice rezzed: an agent that is never asked (chooseRez) leaves every server open. */
const iceRezzed = (s: any, m: any): number => { const c = m?.type === 'REZ_CARD' && C.findCardAnywhere(s, m.cardInstanceId); return c && C.cardDef(c).type_code === 'ice' ? 1 : 0; };

function play(arm: string, seed: number, corp: any, deck: any): any {
  const t = SIDES[arm].runner, low = [0, 0], ms: any = { runner: 0, corp: 0, max: 0 };
  const agent = (side: 'corp' | 'runner'): any => {
    const a = SIDES[arm][side].ai.createAgent(side, 'normal'), timed = (w: () => any): any => { const t0 = performance.now(), x = w(), d = performance.now() - t0; ms[side] += d; if (side === 'runner') ms.max = Math.max(ms.max, d); return x; };
    return { side, chooseRez: (s: any, cards: any[]) => timed(() => a.chooseRez?.(s, cards) ?? null), chooseOffTurn: (s: any) => timed(() => a.chooseOffTurn?.(s) ?? null), chooseAction: (s: any) => timed(() => a.chooseAction(s)) };
  };
  const g = new t.playout.GameRunner({ ...t.core.createInitialGameState(t.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } }, { corp: agent('corp'), runner: agent('runner') });
  const moves: any[] = [];
  let ice = 0;
  for (let i = 0; i < 20000 && !g.state.winner; i++) { const at = g.state; if (!g.step()) break; moves.push(g.last); ice += iceRezzed(at, g.last); low[0] = Math.min(low[0], g.state.runner.score); low[1] = Math.min(low[1], g.state.corp.score); }
  const s: any = g.state;
  return { done: s.winner ? 1 : 0, win: s.winner ? (s.winner === 'runner' ? 1 : 0) : null, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ice, rms: Math.round(ms.runner), cms: Math.round(ms.corp), max: Math.round(ms.max), low, moves };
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
  const seed = from + x, deck = open[x % 11], got: any = {};
  const arms = ['base', 'both', 'corp'];
  for (let j = 0; j < 3; j++) { const arm = arms[(j + Math.floor(y / of)) % 3]; try { got[arm] = play(arm, seed, corp, deck); } catch (e) { got[arm] = { error: String(e).slice(0, 200), moves: [] }; } }
  const line: any = { x, seed, runnerDeck: deck.id };
  for (const arm of arms) { const { moves, ...rest } = got[arm]; line[arm] = rest; if (arm === 'base' || rest.error || got.base.error) continue; rest.same = JSON.stringify(moves) === JSON.stringify(got.base.moves); if (!rest.same) rest.first = parted(seed, corp, deck, got.base.moves, moves); }
  console.log(JSON.stringify(line));
}
