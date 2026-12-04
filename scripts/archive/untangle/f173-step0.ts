/**
 * F173 step 0 (brief netrunner-ai/untangle/briefs/f173-f171b-winning-steal.md, rev 0 step 0 items 2-4 with the rev 1
 * ruling's readers and classes). Counts only: nothing in src. One tree, this checkout's src copied with passive hooks
 * (globalThis.__f173h, a no-op unset; no value changes), plays the g1 batch and NRDB g1 deals (Normal v Normal,
 * GameRunner, RULE-SCRIPT-RULES).
 *
 * Hooked readers of the Runner steal's price on the Corp side (each call reports its board, server, accesses):
 *   runLoss  corp/pools.ts runLoss (the run term's port, rez.ts leoGain's central branch, rezModel gotIn's rest, stopperPaidScore)
 *   stake    corp/pools.ts stake (placement's loss and placement.ts:344's win test)
 *   centralHq / centralRd  corp/pools.ts centralStake (placement's central order and twoTurn)
 *   gotIn    rezModel.ts gotIn's root steal (S2: the Runner's score raised on the board)
 *   leoGain  corp/rez.ts leoGain's stolen branch (S2)
 * For each read the hook asks whether SOME stolen set wins (the Runner's score + the set's points >= 7, rules 1.7.2a and
 * 10.3.1c): the root's agendas (Archives: faceup and facedown, 7.3.3, the rev 1 set) plus the best k agendas of HQ (the
 * Corp's hand) or of R&D (corpRd's pool, never the order, 10.2.2a), k = the read's accesses. A winning read is classed:
 *   root   the root/Archives set alone wins (set2: of 2+ agendas, card by card today)
 *   single one access, one card wins
 *   multi  accesses > 1 and a win is possible (multiOne: one card alone wins; multiTogether: only 2+ cards together win)
 * and by the Corp's score on the read's board (c01, c23, c4). K3 (rev 1 B2, tracker F190): a winning read whose set holds
 * an agenda with an additional steal cost (the engine's stealCost: Méliès City Luxury Line's click, Magistrate Revontulet's
 * credits, Daniela's cards), and whether the Runner's clicks/credits on the read's board cover it (a plain test: clicks
 * left, credits in the pool; not R-D 2a's accessSteal). `moves`: a winning read whose price F173 moves (the Corp on 1+ points, or
 * the set past 7; at Corp 0 a set landing on 7 exactly prices the same both ways).
 *
 * Per decision of the played agents (chooseAction, chooseRez, chooseOffTurn; reads inside its look-ahead count to it):
 * one flag per (reader, class) at most once; `now.*` flags only for reads on the decision's own score (a look-ahead
 * board where a sample has scored or stolen is counted in the plain flags only). Real-board reads per decision (both sides): `board.archWin` (Archives'
 * agendas, faceup + facedown, win: commit 2's class), `board.archWinR` (faceup only: the Runner's view), `board.anyWin`
 * (some server's k=1 set wins), `board.multiWin` (a run under way with extra accesses and a possible win), and the
 * stopper prompts (Anoetic Void, CardAI.stopper) by the run's runLoss (0 / > 0) and the Corp's score (commit 3's class).
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=400" npx vite-node scripts/archive/untangle/f173-step0.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/f173-step0.ts -- POOL=batch,nrdb
 * Summed by scripts/archive/untangle/f173-step0-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { Patch, corpMain, dealsOf, makeTree, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f173-step0', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const KEEP = Number(process.env.KEEP ?? 4);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

const PATCHES: Patch[] = [
  ['ai/corp/pools.ts', '  return loss(state, run.server, 1 + run.extraAccesses);', `  ${G}.__f173h?.('runLoss', state, run.server, 1 + run.extraAccesses);\n  return loss(state, run.server, 1 + run.extraAccesses);`],
  ['ai/corp/pools.ts', '  return { points: points(view, server, accesses), loss: loss(view, server, accesses) };', `  ${G}.__f173h?.('stake', view, server, accesses);\n  return { points: points(view, server, accesses), loss: loss(view, server, accesses) };`],
  [
    'ai/corp/pools.ts',
    '  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);',
    `  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);\n  if (${G}.__f173h) {\n    ${G}.__f173h('centralHq', { ...state, corp: { ...state.corp, hq: hand } }, 'hq', 1);\n    ${G}.__f173h('centralRd', state, 'rd', 1);\n  }`,
  ],
  ['ai/rezModel.ts', '  // runLoss on the board with the root agendas already taken', `  ${G}.__f173h?.('gotIn', state, server.id, 1, agendas);\n  // runLoss on the board with the root agendas already taken`],
  ['ai/corp/rez.ts', '  if (agendas.length > 0) {\n    const stolen = structuredClone(state);', `  if (agendas.length > 0) ${G}.__f173h?.('leoGain', state, server.id, 1, agendas);\n  if (agendas.length > 0) {\n    const stolen = structuredClone(state);`],
];

type Tally = Record<string, number>;
const bump = (t: Tally, k: string, v = 1) => (t[k] = (t[k] ?? 0) + v);
const bucket = (score: number) => (score <= 1 ? 'c01' : score <= 3 ? 'c23' : 'c4');

async function main() {
  const dir = makeTree(root, 'f173', PATCHES);
  const t = await loadTree('f173', dir);
  const core = t.core;
  const imp = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const pools = await imp('ai/corp/pools.ts');
  const hidden = await imp('ai/hiddenPool.ts');
  const runMod = await imp('core/engine/actions/run.ts');
  const isAgenda = (c: any) => core.cardDef(c).type_code === 'agenda';
  const pts = (c: any) => core.cardDef(c).agenda_points ?? 0;
  const codePts = (code: string) => core.getCardDefinition(code)?.agenda_points ?? 0;

  /** The decision now being made by a played agent (reads inside it are its), and its flags. */
  let dec: { side: string; flags: Set<string>; cs: number; rs: number } | null = null;
  let hookBusy = false;

  /** Does some stolen set win on this read; its class and K3. */
  function readSet(s: any, server: string, accesses: number, rootCards?: any[]) {
    const need = 7 - s.runner.score;
    if (need <= 0 || s.winner) return null;
    const sv = s.corp.servers[server];
    if (!sv) return null;
    const rootA: any[] = rootCards ?? (server === 'archives' ? [...sv.root, ...s.corp.archives.faceUp, ...s.corp.archives.faceDown] : sv.root).filter(isAgenda);
    const rootPts = rootA.reduce((n: number, c: any) => n + pts(c), 0);
    let each: number[] = [];
    let k = 0;
    let costed: any[] = [];
    if (!rootCards && server === 'hq') {
      const hand = s.corp.hq.filter(isAgenda);
      each = hand.map(pts);
      k = Math.min(accesses, s.corp.hq.length);
      costed = hand;
    } else if (!rootCards && server === 'rd') {
      each = hidden.corpRd(s).agendas.map(codePts);
      k = Math.min(accesses, s.corp.rd.length);
    }
    const sorted = [...each].sort((a, b) => b - a);
    const best = sorted.slice(0, k).reduce((a, b) => a + b, 0);
    if (rootPts + best < need) return { win: false };
    let cls: string;
    if (rootPts >= need) cls = rootA.length >= 2 ? 'set2' : 'root';
    else if (accesses <= 1) cls = 'single';
    else cls = rootPts + (sorted[0] ?? 0) >= need ? 'multiOne' : 'multiTogether';
    // K3: an additional steal cost on an agenda the winning set can hold (the root's, HQ's own; R&D's unseen: active cards' costs)
    let cost = { clicks: 0, credits: 0, gripToBottom: 0 };
    for (const a of [...rootA, ...costed, { instanceId: '', cardCode: '' }]) {
      const c = runMod.stealCost(s, a);
      cost = { clicks: Math.max(cost.clicks, c.clicks), credits: Math.max(cost.credits, c.credits), gripToBottom: Math.max(cost.gripToBottom, c.gripToBottom) };
    }
    const anyCost = cost.clicks + cost.credits + cost.gripToBottom > 0;
    const clicks = s.activeRun ? s.runner.clicks : s.runner.clicks - 1;
    const unpayable = anyCost && (clicks < cost.clicks || s.runner.credits < cost.credits);
    // The price moves (today's pointGain against the game price) unless the Corp is on 0 and the set lands on 7 exactly
    const moves = s.corp.score > 0 || rootPts + best > need;
    return { win: true, cls, anyCost, unpayable, moves };
  }

  (globalThis as any).__f173h = (reader: string, s: any, server: string, accesses: number, rootCards?: any[]) => {
    if (!dec || hookBusy) return;
    hookBusy = true;
    try {
      const r = readSet(s, server, accesses, rootCards);
      if (!r) return;
      dec.flags.add(`read.${reader}`);
      if (!r.win) return;
      const b = bucket(s.corp.score);
      for (const k of [`win.${reader}`, `win.${reader}.${b}`, 'win.any', `win.any.${b}`, `cls.${r.cls}`, `cls.${r.cls}.${b}`]) dec.flags.add(k);
      if (r.moves) for (const k of [`moves.${reader}`, 'moves.any', `moves.any.${b}`]) dec.flags.add(k);
      // On the decision's own score (not a look-ahead board where a sample has moved the score on)
      if (s.runner.score === dec.rs && s.corp.score === dec.cs) for (const k of [`now.win.${reader}`, `now.win.any.${b}`, ...(r.moves ? [`now.moves.any.${b}`, `now.moves.${reader}`] : []), `now.cls.${r.cls}`]) dec.flags.add(k);
      if (r.anyCost) dec.flags.add(`k3.costed.${reader}`);
      if (r.unpayable) dec.flags.add(`k3.unpayable.${reader}`);
    } finally {
      hookBusy = false;
    }
  };

  /** Real-board facts of a decision (both sides). */
  function boardFlags(s: any, flags: Set<string>) {
    const need = 7 - s.runner.score;
    if (need <= 0 || s.winner) return;
    const b = bucket(s.corp.score);
    const arch = [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].filter(isAgenda);
    const archPts = arch.reduce((n: number, c: any) => n + pts(c), 0);
    if (archPts >= need) {
      flags.add('board.archWin');
      flags.add(`board.archWin.${b}`);
      if (arch.length >= 2) flags.add('board.archWin.set2');
    }
    if (s.corp.archives.faceUp.filter(isAgenda).reduce((n: number, c: any) => n + pts(c), 0) >= need) flags.add('board.archWinR');
    for (const id of Object.keys(s.corp.servers)) {
      hookBusy = true;
      try {
        const r = readSet(s, id, 1);
        if (r?.win) {
          flags.add('board.anyWin');
          flags.add(`board.anyWin.${b}`);
          break;
        }
      } finally {
        hookBusy = false;
      }
    }
    const run = s.activeRun;
    if (run && run.extraAccesses > 0) {
      hookBusy = true;
      try {
        const r = readSet(s, run.server, 1 + run.extraAccesses);
        if (r?.win) flags.add(`board.multiWin.${r.cls}`);
      } finally {
        hookBusy = false;
      }
    }
    const p: any = core.activePrompt(s);
    if (p && p.side === 'corp' && p.source && t.cards[p.source.cardCode]?.stopper && run) {
      hookBusy = true;
      let L: number;
      let win: boolean;
      try {
        L = pools.runLoss(s);
        win = !!readSet(s, run.server, 1 + run.extraAccesses)?.win;
      } finally {
        hookBusy = false;
      }
      flags.add(`stop.${L > 0 ? 'loss' : 'zero'}`);
      if (L > 0) flags.add(`stop.loss.${b}${win ? '.win' : ''}`);
    }
  }

  for (const { pool, d } of dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard)) {
    try {
      t.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents: any = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
      const tally: Tally = {};
      const examples: Record<string, string[]> = {};
      for (const side of ['corp', 'runner'])
        for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
          const f = agents[side][m];
          if (typeof f !== 'function') continue;
          const bound = f.bind(agents[side]);
          agents[side][m] = (s: any, ...rest: any[]) => {
            if (dec) return bound(s, ...rest);
            const kind = m === 'chooseRez' ? 'rez' : m === 'chooseOffTurn' ? 'offTurn' : side === 'corp' && corpMain(core, s) ? 'main' : core.activePrompt(s) ? 'prompt' : s.activeRun ? 'run' : 'other';
            dec = { side, flags: new Set(), cs: s.corp.score, rs: s.runner.score };
            const flags = dec.flags;
            try {
              return bound(s, ...rest);
            } finally {
              dec = null;
              boardFlags(s, flags);
              bump(tally, `dec.${side}`);
              bump(tally, `dec.${side}.${kind}`);
              for (const fl of flags) {
                bump(tally, `${side}:${fl}`);
                bump(tally, `${side}:${kind}:${fl}`);
                const ex = (examples[`${side}:${fl}`] ??= []);
                if (ex.length < KEEP && /^(cls\.|k3\.|board\.archWin|board\.multiWin|stop\.loss|moves\.any\.|now\.moves\.any|now\.cls)/.test(fl))
                  ex.push(`T${s.turnNumber} ${kind} ${s.corp.score}-${s.runner.score}${s.activeRun ? ` run ${s.activeRun.server}+${s.activeRun.extraAccesses}` : ''}`);
              }
            }
          };
        }
      let step = 0;
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      const e = g.state;
      out({ kind: 'deal', pool, seed: d.seed, corp: d.corpDeck, runner: d.runnerDeck, T: e.turnNumber, steps: step, winner: e.winner ?? null, score: `${e.corp.score}-${e.runner.score}`, tally, examples });
    } catch (e) {
      dec = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
