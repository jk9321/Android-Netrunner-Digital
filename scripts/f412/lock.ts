/**
 * Measurement only: which of the three parts of R-562's change moves the Corp's choices. Beta's AIs (base=<sha>) play the game;
 * at every choice of the Corp's, each arm is asked its own copy of the same board, by an agent that has seen the whole game.
 *   all    r562.patch as it played (every reading the Corp's code makes, its imagined Runner's included)
 *   steal  an unadvanced remote card's steal at the remote share (breachWorth.ts) alone
 *   sat    no iced-remote factor for a card that sat a whole Corp turn (hiddenPool.ts) alone
 *   fear   the threat of the Runner's own steal at its chance (damageClock.ts) alone
 *   own    all three, read only in a decision that is the Corp's (pricing rootSide), as a build for the Corp alone would
 * Each arm is a copy of src of its own, so no cache or switch is shared. A row a game: asks, each arm's time, its slowest
 * choice, and every choice an arm changes, with its board.
 *   SHARD=0/256 ARGS="n=528 seeds=169000000 base=<sha>" bun scripts/f412/lock.ts      max=<n>: n games a shard
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'f412' });
const ARGS = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string): string => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [K, OF] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '528'), SEEDS = +arg('seeds', '169000000'), max = +arg('max', '1e9'), base = arg('base', '');
if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('base=<full sha> is missing');

const ARMS = ['base', 'all', 'steal', 'sat', 'fear', 'own'] as const;
type Arm = (typeof ARMS)[number];
const root = process.cwd(), home = join(root, 'src-f412');
/** One place of a part, put back to beta's reading where `on` is false. */
function edit(at: string, file: string, find: string, by: string): void {
  const path = join(at, 'src/ai', file), src = readFileSync(path, 'utf8');
  if (src.split(find).length !== 2) throw new Error(`${file} has moved: the arms would be the same`);
  writeFileSync(path, src.replace(find, () => by));
}
if (!existsSync(home)) {
  for (let go = 0; ; go++) {
    try { execSync(`git cat-file -e ${base}^{tree} 2>/dev/null || git fetch --depth=1 origin ${base}`); break; } catch (e) { if (go === 20) throw e; execSync('sleep 3'); }
  }
  const own = `${home}.${process.pid}`;
  for (const arm of ARMS) {
    const at = join(own, arm);
    mkdirSync(at, { recursive: true });
    execSync(`git archive ${base} src | tar -x -C ${at}`);
    if (arm === 'base') continue;
    execSync(`patch -s -p1 --fuzz=0 < ${join(root, 'scripts/f412/r562.patch')}`, { cwd: at });
    if (arm === 'all') continue;
    const on = (part: string): string => (arm === 'own' ? "(pricing().rootSide === 'corp')" : String(arm === part));
    edit(at, 'breachWorth.ts', 'unseenSteal(state, serverId, serverDeny(state, serverId), purse', `unseenSteal(state, serverId, ${on('steal')} ? serverDeny(state, serverId) : card.advancementCounters > 0 ? P(K.denyRemote) : P(K.denyCentral), purse`);
    edit(at, 'hiddenPool.ts', '!hasSat(state, card) ?', `!(${on('sat')} && hasSat(state, card)) ?`);
    edit(at, 'damageClock.ts', '  const { ownSteal, anchor } = pricing();\n', `  if (!${on('fear')}) return undefined;\n  const { ownSteal, anchor } = pricing();\n`);
    edit(at, 'breachWorth.ts', "import { P, plan } from './pricing';", "import { P, plan, pricing } from './pricing';");
    edit(at, 'hiddenPool.ts', "import { P } from './pricing';", "import { P, pricing } from './pricing';");
  }
  try { renameSync(own, home); } catch { if (!existsSync(home)) cpSync(own, home, { recursive: true }); rmSync(own, { recursive: true, force: true }); }
}
// In this order: the engine's index first (its modules register with each other as they load)
const load = async (arm: Arm): Promise<any> => {
  const got: any = {};
  for (const [name, m] of Object.entries({ core: 'core/index', ai: 'ai/index', playout: 'ai/playout', decks: 'data/decks', pool: 'data/testDecks/standardPool', value: 'ai/valueModel' })) got[name] = await import(join(home, arm, 'src', `${m}.ts`));
  return got;
};
const M: any[] = [];
for (const arm of ARMS) M.push(await load(arm));
const B = M[0];

const open = (side: string): any[] => B.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === side && !B.pool.STANDARD_HELD_BACK.includes(d.id));
const corps = open('corp'), runners = open('runner');
/** Every open Corp list against every open Runner list. */
const pairings = runners.flatMap((_, k) => corps.map((corp, i) => ({ corp, runner: runners[(i + k) % runners.length] })));

const show = (s: any, a: any): string => {
  if (!a) return 'no rez';
  const card = a.cardInstanceId ? B.core.findCardAnywhere(s, a.cardInstanceId) : undefined;
  return `${a.type} ${card ? B.core.cardDef(card).title : ''}${a.targetServerId ? ` > ${a.targetServerId}` : a.asNewRemote ? ' > new' : ''}${a.choice ? ` ${JSON.stringify(a.choice)}` : ''}`;
};

function lock(seed: number, corp: any, runner: any): any {
  for (const t of M) t.value.clearBuildTargets();
  const ms = ARMS.map(() => 0), slow = { ms: ARMS.map(() => 0), t: 0 }, diff: any[] = [];
  let asked = 0;
  const agents = M.map(t => t.ai.createAgent('corp', 'normal'));
  const six = new Proxy(agents[0], {
    get(target: any, key: string) {
      const f = target[key];
      if (typeof f !== 'function') return f;
      if (!/^choose/.test(key)) return f.bind(target);
      return (s: any, cards?: any[]) => {
        const at = asked++, out: any[] = [], took = ARMS.map(() => 0);
        // The arm asked first takes turns, and each has a copy of its own, so none has the warmer caches
        for (let j = 0; j < ARMS.length; j++) {
          const arm = (at + j) % ARMS.length, [board, mine] = structuredClone([s, cards]), t = performance.now();
          out[arm] = agents[arm][key](board, mine);
          took[arm] = performance.now() - t;
        }
        took.forEach((x, arm) => (ms[arm] += x));
        if (Math.max(...took) > Math.max(...slow.ms)) Object.assign(slow, { ms: took.map(Math.round), t: s.turnNumber });
        const moved = ARMS.filter((_, arm) => JSON.stringify(out[arm]) !== JSON.stringify(out[0]));
        if (moved.length)
          diff.push({ ask: key, t: s.turnNumber, clicks: [s.corp.clicks, s.runner.clicks], run: s.activeRun?.server, credits: [s.corp.credits, s.runner.credits], pts: [s.corp.score, s.runner.score], was: show(s, out[0]), now: Object.fromEntries(moved.map(a => [a, show(s, out[ARMS.indexOf(a)])])), acts: out, cards: cards?.map(c => c.instanceId), board: structuredClone(s) });
        return out[0];
      };
    },
  });
  const g = new B.playout.GameRunner({ ...B.core.createInitialGameState(B.decks.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: six, runner: B.ai.createAgent('runner', 'normal') });
  for (let i = 0; i < 20000 && !g.state.winner; i++) if (!g.step()) break;
  return { win: g.state.winner ?? null, t: g.state.turnNumber, asked, ms: ms.map(Math.round), slow, diff };
}

for (let i = K, n = 0; i < N && n < max; i += OF, n++) {
  const { corp, runner } = pairings[i % pairings.length], seed = SEEDS + i;
  try { console.log(JSON.stringify({ i, seed, corp: corp.id, runner: runner.id, ...lock(seed, corp, runner) })); } catch (e) { console.log(JSON.stringify({ i, seed, err: String((e as Error).stack).slice(0, 400) })); }
}
