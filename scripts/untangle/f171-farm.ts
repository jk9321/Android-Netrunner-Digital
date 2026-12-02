/**
 * F171a's farm read (brief netrunner-ai/untangle/briefs/f171-stopper-cost-priced.md rev 1 ruling, "Bars"; red team
 * adversarial/2026-12-02-f171/findings.md M1, M2 and the suggested named reads). Measurement only; nothing in src.
 *
 * Two trees, each its own module graph (runner-rework/facts-trees.ts loadTree): parent (BASE's src from git) and tip (this
 * checkout's src). Each tree plays its OWN game of every deal whose Corp deck holds a card with a stopper entry
 * (Normal v Normal, the batch's deal), and every Corp prompt of a stopper card is logged:
 *  - at the stopper's first step (the approach prompt): the server, its root class ('alone': the stopper card only;
 *    'trashable': a non-agenda Corp card beside it; 'agenda': an agenda in the root), runLoss (0 or > 0), the answer;
 *  - whether the cost was paid (the log's line), what it trashed (agendas counted), and what the run did after it:
 *    stolen points, Corp cards the Runner trashed (by title), the game lost on that run;
 *  - per Runner turn and server: fires that still ended in a steal on that server this turn (M2).
 * Bars (rev 1): fires on agenda-less servers ('alone' + 'trashable', runLoss 0) go to near 0; fires where runLoss > 0 are
 * not moved by the change (the path is untouched; in each tree's own game they are read as counts, not paired).
 *
 *   ARGS="BASE=<full sha> POOL=nrdb DEALS=1001" npx vite-node scripts/untangle/f171-farm.ts
 *   SHARD=0/256 npx vite-node scripts/untangle/f171-farm.ts -- BASE=<full sha> POOL=batch,nrdb
 * Summed by scripts/untangle/f171-farm-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, readArgs } from './trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f171-farm', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 12000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type TreeName = 'parent' | 'tip';

function trees(): Record<TreeName, string> {
  rmSync(root, { recursive: true, force: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const dirs = { parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true });
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { pools: any }> = {};
  for (const n of ['parent', 'tip'] as const) {
    const t = await loadTree(n, dirs[n]);
    T[n] = { ...t, pools: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/corp/pools.ts')) };
  }
  const cards = T.tip.cards;
  const deckHasStopper = (deck: any) => stopperCodes(deck).length > 0;
  const stopperCodes = (deck: any): string[] => {
    const codes = new Set<string>();
    const s = T.tip.core.createInitialGameState(T.tip.decks.deckGameSetup(1, deck, DECK_POOL.find(x => x.side === 'runner')!));
    for (const c of [...s.corp.rd, ...s.corp.hq]) if (cards[c.cardCode]?.stopper) codes.add(c.cardCode);
    return [...codes];
  };

  const sources = dealsOf(POOLS, DEALS).filter(({ d }) => {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    return !!c && deckHasStopper(c);
  });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, deals: mine.length, of: sources.length, loadS: Math.round((Date.now() - started) / 1000) });

  for (const { pool, d } of mine) {
    for (const n of ['parent', 'tip'] as const) {
      if (elapsed() > MAX_MIN) {
        out({ kind: 'cut', pool, seed: d.seed, tree: n });
        continue;
      }
      try {
        const t = T[n];
        const core = t.core;
        t.clear();
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
        const g = new t.GameRunner(core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
        const title = (code: string) => core.getCardDefinition(code)?.title ?? code;
        const isAgenda = (x: any) => core.cardDef(x).type_code === 'agenda';
        const asks: any[] = [];
        // Steals on a run on a server whose root holds a stopper card, by turn and server (M2: fires that still ended in a steal there)
        const steals: { T: number; server: string; points: number }[] = [];
        // The open ask: an approach answered, waiting for its run's end (and its cost step, when paid)
        let open: any = null;
        let step = 0;
        for (; step < MAX_STEPS && !g.state.winner; step++) {
          const b: GameState = g.state;
          const p: any = core.activePrompt(b);
          const first = p && p.side === 'corp' && p.source && cards[p.source.cardCode]?.stopper && b.activeRun && !(open && open.instanceId === p.source.instanceId);
          let ask: any = null;
          if (first) {
            const sv = b.corp.servers[b.activeRun!.server];
            const others = (sv?.root ?? []).filter((x: any) => x.instanceId !== p.source.instanceId);
            const cls = others.some(isAgenda) ? 'agenda' : others.length ? 'trashable' : 'alone';
            ask = {
              T: b.turnNumber,
              card: p.source.cardCode,
              server: b.activeRun!.server,
              cls,
              root: others.map((x: any) => title(x.cardCode)),
              loss: Math.round(Number(t.pools.runLoss(b)) * 100) / 100,
              hq: b.corp.hq.length,
              hqAgendas: b.corp.hq.filter(isAgenda).length,
              credits: b.corp.credits,
              runnerClicks: b.runner.clicks,
              runnerScore: b.runner.score,
              corpTrashedBefore: [...b.corp.archives.faceUp, ...b.corp.archives.faceDown].map((x: any) => x.instanceId),
              instanceId: p.source.instanceId,
            };
          }
          const more = g.step();
          const s: GameState = g.state;
          if (ask) {
            const choice: any = (g.last as any)?.choice;
            ask.answer = choice?.optionId ?? (choice?.cardInstanceIds ? 'cards' : JSON.stringify(g.last).slice(0, 60));
            open = { ...ask, scoreBefore: b.runner.score, hqBefore: b.corp.hq.map((x: any) => x.instanceId), paid: false, trashedAgendas: 0, stole: 0, runnerTrashed: [] as string[] };
            asks.push(open);
          }
          if (open) {
            const lm = s.log.slice(b.log.length).map((e: any) => e.message).join(' / ');
            if (/paid .* and trashed .* from HQ/.test(lm) || (/Anoetic Void/.test(lm) && /paid 2/.test(lm))) {
              open.paid = true;
              const gone = b.corp.hq.filter((x: any) => !s.corp.hq.some((y: any) => y.instanceId === x.instanceId));
              open.trashedAgendas += gone.filter(isAgenda).length;
              open.trashed = gone.map((x: any) => title(x.cardCode));
            }
            for (const m of lm.split(' / ')) {
              const tr = /^Runner (?:paid \d+ \[credit\] to )?trash(?:ed)? (.+?)\.?$/.exec(m) ?? /Runner paid \d+ to trash (.+?)\.?$/.exec(m);
              if (tr) open.runnerTrashed.push(tr[1]);
            }
            if (s.runner.score > b.runner.score) open.stole += s.runner.score - b.runner.score;
            if (s.winner) open.gameEndedOnRun = s.winner;
            if (!s.activeRun) open = null;
          }
          const run = b.activeRun;
          if (run && s.runner.score > b.runner.score && (b.corp.servers[run.server]?.root ?? []).some((x: any) => cards[x.cardCode]?.stopper))
            steals.push({ T: b.turnNumber, server: run.server, points: s.runner.score - b.runner.score });
          if (!more) break;
        }
        const e: GameState = g.state;
        out({
          kind: 'game',
          pool,
          seed: d.seed,
          tree: n,
          corp: d.corpDeck,
          runner: d.runnerDeck,
          winner: e.winner ?? null,
          T: e.turnNumber,
          score: `${e.corp.score}-${e.runner.score}`,
          steps: step,
          asks: asks.map(a => {
            const x = { ...a };
            for (const k of ['corpTrashedBefore', 'hqBefore', 'instanceId', 'scoreBefore']) delete x[k];
            return x;
          }),
          steals,
        });
      } catch (err) {
        out({ kind: 'error', pool, seed: d.seed, tree: n, error: String((err as Error)?.stack ?? err).slice(0, 600) });
      }
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
