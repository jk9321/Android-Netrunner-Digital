/**
 * R-550: the picks of one tree at the decisions of recorded games, one line each, to compare two trees (diff the outputs).
 * Run from the tree to ask, with a recording already unpacked. Each decision is asked of a fresh agent, the caches cleared.
 *
 * ARGS: dir=<unpacked recording> tree=<repo root> every=<one decision in n> side=corp|runner secs=<n>; SHARD=k/n games
 */
import { readFileSync, readdirSync } from 'node:fs';
Object.assign(globalThis, { __ALL_DECKS__: true, __BETA_TOOLS__: true, __APP_VERSION__: 'r550' });
/* eslint-disable @typescript-eslint/no-explicit-any */
const args = Object.fromEntries(process.argv.slice(2).map(a => a.split(/=(.*)/s).slice(0, 2)));
const AI: any = await import(`${args.tree}/src/ai/index.ts`);
const C: any = await import(`${args.tree}/src/core/index.ts`);
const D: any = await import(`${args.tree}/src/data/decks.ts`);
const SP: any = await import(`${args.tree}/src/data/testDecks/standardPool.ts`);
const { aiCacheClears } = await import(`${args.tree}/scripts/cache-clears.ts`);
const clear = () => { for (const [k, f] of Object.entries(aiCacheClears)) if (k !== 'known') (f as () => void)(); };
const [SK, SN] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const END = Date.now() + Number(args.secs ?? 1e6) * 1000;
const deck = (n: string) => SP.STANDARD_POOL_DECKS.find((d: any) => d.name === n);
let index = 0, n = 0, ms = 0, asked = 0;
out: for (const f of (readdirSync(args.dir, { recursive: true }) as string[]).filter(x => /games-.*jsonl$/.test(x)).sort()) for (const line of readFileSync(`${args.dir}/${f}`, 'utf8').split('\n')) {
  if (!line.startsWith('{"config"') || index++ % SN !== SK) continue;
  const rec = JSON.parse(line);
  const c = deck(rec.config.corp), u = deck(rec.config.runner);
  if (!c || !u) continue;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(rec.config.seed, c, u)), stops: rec.startStops };
  try {
    for (const [i, m] of rec.moves.entries()) {
      if (Date.now() > END) break out;
      if (m.player === args.side && !s.winner && n++ % Number(args.every ?? 20) === 0) {
        clear();
        const t = performance.now();
        const a = AI.createAgent(args.side, 'normal').chooseAction(s);
        ms += performance.now() - t;
        asked++;
        console.log(`${rec.config.seed}|${c.id}|${u.id}|${i} ${JSON.stringify(a)}`);
      }
      s = C.executeAction(s, m);
    }
  } catch (e: any) { console.log(`${rec.config.seed}|${c.id}|${u.id} ERR ${String(e.message).slice(0, 80)}`); }
}
console.error(JSON.stringify({ asked, ms: Math.round(ms / Math.max(1, asked)) }));
