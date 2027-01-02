/**
 * R-346: one more play in the deciding Runner's look-ahead (runner/extraPlace.ts) against beta, whole games.
 * Arms: base = beta=<full sha>'s src/, new = this tree's src/, both sides each. 5,016 deals of the open lists (132 pairings x 38) from `from`, then 372
 * with a held-back list (93 pairings x 4) from `back`. One JSON line a deal; where the arms part, the first changed choice with its board's facts.
 * `clears`: basic tag clears the Runner made. `added`: the turns an added play was worth the most of those looked at, by card. `tags`: the Runner's at the end.
 * A game that stopped without a winner has done 0: count it apart, never as a loss.
 * at=, n=: the deals from at up to n (4 runs of 1,347: about 5 a job); only=3,17,...: those deals alone (the ones a run lost to the job's time limit).
 *   ARGS="beta=<sha> from=90000000 back=90100000 n=5388" SHARD=0/256 bun scripts/r346/games.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '90000000')), fromBack = Number(arg('back', '90100000')), n = Number(arg('n', '5388')), sha = arg('beta', ''), root = process.cwd(), OPEN = 5016;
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
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', diag: 'ai/diagnostics', pricing: 'ai/pricing', decks: 'data/decks', pool: 'data/testDecks/standardPool' })) got[name] = await import(join(at, `${m}.ts`));
  return got;
};
const T: Record<string, any> = { base: await load(betaTree()), new: await load(join(root, 'src')) };
const C = T.new.core;
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool', 'std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami'];
const pairs = T.new.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'corp').flatMap((c: any) => T.new.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'runner').map((u: any) => [c, u]));
const held = ([c, u]: any): boolean => HELD.includes(c.id) || HELD.includes(u.id);
const open = pairs.filter((p: any) => !held(p)), back = pairs.filter(held);
if (open.length !== 132 || back.length !== 93) throw new Error(`pairings ${open.length} open, ${back.length} held back`);

/** 1 when `m` rezzes ice. The reader refuses a run with no ice rezzed: an agent that is never asked (chooseRez) leaves every server open. */
const iceRezzed = (s: any, m: any): number => { const c = m?.type === 'REZ_CARD' && C.findCardAnywhere(s, m.cardInstanceId); return c && C.cardDef(c).type_code === 'ice' ? 1 : 0; };

function play(arm: string, seed: number, corp: any, deck: any): any {
  const t = T[arm], ms: any = { runner: 0, corp: 0, max: 0 }, added = new Map<string, string>();
  let clears = 0, looked: { values: number[]; plays: any[] } | undefined;
  const agent = (side: 'corp' | 'runner'): any => {
    const a = t.ai.createAgent(side, 'normal'), timed = (w: () => any): any => { const t0 = performance.now(), x = w(), d = performance.now() - t0; ms[side] += d; if (side === 'runner') ms.max = Math.max(ms.max, d); return x; };
    return { side, chooseRez: (s: any, cards: any[]) => timed(() => a.chooseRez?.(s, cards) ?? null), chooseOffTurn: (s: any) => timed(() => a.chooseOffTurn?.(s) ?? null), chooseAction: (s: any) => timed(() => a.chooseAction(s)) };
  };
  const g = new t.playout.GameRunner({ ...t.core.createInitialGameState(t.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } }, { corp: agent('corp'), runner: agent('runner') });
  const moves: any[] = [];
  let ice = 0;
  t.diag.withDiagnostics((d: any) => {
    d.onCandidates = (side: string, values: number[], plays: any[]) => { if (side === 'runner' && t.pricing.pricing().rootSide === 'runner') looked = { values, plays }; };
    for (let i = 0; i < 20000 && !g.state.winner; i++) {
      const at = g.state;
      looked = undefined;
      if (!g.step()) break;
      moves.push(g.last);
      ice += iceRezzed(at, g.last);
      if (g.last.type === 'REMOVE_TAG') clears++;
      const v = (looked as any)?.values;
      if (v?.length === 5 && v[4] > Math.max(...v.slice(0, 4))) {
        const c = C.findCardAnywhere(at, (looked as any).plays[4].cardInstanceId);
        if (!added.has(String(at.turnNumber))) added.set(String(at.turnNumber), c ? C.cardDef(c).title : '?');
      }
    }
  });
  const s: any = g.state;
  return { done: s.winner ? 1 : 0, win: s.winner ? (s.winner === 'runner' ? 1 : 0) : null, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, ice, rms: Math.round(ms.runner), cms: Math.round(ms.corp), max: Math.round(ms.max), tags: s.runner.tags, clears, added: [...added.values()], moves };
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
  const seed = x < OPEN ? from + x : fromBack + x - OPEN, [corp, deck] = x < OPEN ? open[x % 132] : back[(x - OPEN) % 93], got: any = {};
  const arms = ['base', 'new'];
  for (let j = 0; j < 2; j++) { const arm = arms[(j + Math.floor(y / of)) % 2]; try { got[arm] = play(arm, seed, corp, deck); } catch (e) { got[arm] = { error: String(e).slice(0, 200), moves: [] }; } }
  const line: any = { x, seed, held: x < OPEN ? 0 : 1, corpDeck: corp.id, runnerDeck: deck.id };
  for (const arm of arms) { const { moves, ...rest } = got[arm]; line[arm] = rest; if (arm === 'base' || rest.error || got.base.error) continue; rest.same = JSON.stringify(moves) === JSON.stringify(got.base.moves); if (!rest.same) rest.first = parted(seed, corp, deck, got.base.moves, moves); }
  console.log(JSON.stringify(line));
}
