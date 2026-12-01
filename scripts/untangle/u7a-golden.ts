/**
 * Untangle U7a step 0, the hand traces first (brief rev 1 item 1, red team M6): the runner-facts golden's boards
 * (scripts/runner-rework/facts-golden-lib.ts, built in a patched copy: u7a-lib.ts makeTree with `golden`), each asked at
 * the golden's own Corp rez window (its corpRez: the board's ice approached on a fresh run). At each window the copy's
 * fresh Normal Corp is asked with the count on (u7a-lib.ts installBoth), and the copy's Runner plays on after the rez
 * (playedAfterRez). One JSON line per window where the walk was asked or today's runBypassed says bypassed; one `b` line
 * per window reached. Deterministic; runs in about a minute.
 *
 *   npx vite-node scripts/untangle/u7a-golden.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join } from 'node:path';
import type { CardInstance, GameState } from '../../src/core';
import { WindowRec, installAsk, installBoth, loadTree, makeTree, playedAfterRez } from './u7a-lib';

async function main() {
  const dir = makeTree(join(process.env.TROOT ?? '.u7a-tree', 'golden'), true);
  const t = await loadTree(dir);
  const ask = { asks: 0, gated: 0, ms: 0 };
  installAsk(t, ask);
  let recs: WindowRec[] = [];
  const stats: Record<string, number> = {};
  installBoth(t, () => 'golden', r => recs.push(r), stats);
  const g = globalThis as any;
  g.__u7aWindow = (st: GameState, ice: CardInstance) => {
    const board = `${g.__u7aBoard}${g.__u7aTwin ? ' [twin]' : ''}`;
    const copy = structuredClone(st);
    t.clear();
    recs = [];
    t.U7A.count = true;
    let pick: any;
    try {
      pick = t.createAgent('corp', 'normal').chooseRez(copy, t.rezCandidates(copy, 'approach_ice'));
    } finally {
      t.U7A.count = false;
    }
    console.log(JSON.stringify({ k: 'b', board, ice: t.core.cardDef(ice).title, pick: pick?.type === 'REZ_CARD' ? 'rez' : 'pass', recorded: recs.length }));
    for (const r of recs) console.log(JSON.stringify({ k: 'w', board, ...r, played: playedAfterRez(t, st, ice) }));
  };
  await import(/* @vite-ignore */ join(dir, 'scripts/runner-rework/facts-golden-lib.ts'));
  console.log(JSON.stringify({ k: 'done', stats, ask }));
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
