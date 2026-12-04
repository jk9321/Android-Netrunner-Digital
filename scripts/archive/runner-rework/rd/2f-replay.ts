/**
 * R-D 2f due diligence (brief runner-rework/briefs/rd-2f-which-credits.md, Jeff 2026-12-02 "replay the named boards"):
 * plays deals Normal v Normal on the current tree and prints every Runner payment (the action's first payment, as
 * paymentQuote sees it) where a card's credits pay while the pool could pay too, with the stealth cards' part, whether
 * a stealth-only cost is on the Runner's board (Baker, Corsair, Lampades installed), and Baker's runs and redirects.
 * TURN=<n> also prints every Runner action of that turn with its quote. Measurement only: nothing in src changes.
 *
 *   npx vite-node scripts/archive/runner-rework/rd/2f-replay.ts -- POOL=nrdb DEALS=1001,1101 [TURN=19]
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { activePrompt, createInitialGameState, findCardAnywhere, getCardDefinition, paymentQuote } from '../../../../src/core';
import { isStealth } from '../../../../src/core/engine/cardEffects';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';

const args = Object.fromEntries(process.argv.slice(2).filter(x => x.includes('=')).map(x => x.split('=')));
const POOL = args.POOL ?? 'nrdb';
const DEALS = String(args.DEALS ?? '').split(',').filter(Boolean);
const TURN = args.TURN ? Number(args.TURN) : null;
const FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const title = (code?: string) => (code ? getCardDefinition(code)?.title ?? code : '?');
const STEALTH_USES = new Set(['Baker', 'Corsair', 'Lampades']);

for (const d of JSON.parse(readFileSync(FILES[POOL], 'utf8')) as any[]) {
  if (DEALS.length && !DEALS.includes(String(d.seed))) continue;
  const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  console.log(`\n## ${POOL}:${d.seed} ${d.corpDeck} v ${d.runnerDeck} (recorded winner ${d.winner})`);
  const runner = createAgent('runner', 'normal');
  const corp = createAgent('corp', 'normal');
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp, runner });
  let n = 0;
  const tally: Record<string, number> = {};
  const inc = (k: string) => (tally[k] = (tally[k] ?? 0) + 1);
  for (; n < 4000 && !g.state.winner; n++) {
    const s = g.state;
    if (!g.step()) break;
    const after = g.state;
    const act: any = g.last;
    if (!act || act.player !== 'runner') continue;
    const q = paymentQuote(s, act);
    const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
    const stealthUse = rig.filter(x => STEALTH_USES.has(title(x.cardCode))).map(x => title(x.cardCode));
    const line = (why: string) =>
      `T${s.turnNumber} ${s.activeRun ? `run ${s.activeRun.server}/${s.activeRun.phase}` : 'main'} ${act.type}${act.cardInstanceId ? ' ' + title(findCardAnywhere(s, act.cardInstanceId)?.cardCode) : ''}${activePrompt(s) ? ' prompt ' + activePrompt(s)!.kind : ''} | pool ${s.runner.credits} | ${q ? `pays ${q.amount}: ` + q.sources.map(x => `${x.cardInstanceId ? title(findCardAnywhere(s, x.cardInstanceId)?.cardCode) : x.key} ${x.auto}/${x.max}`).join(', ') : 'no payment'} | stealth uses: ${stealthUse.join('+') || 'none'} ${why}`;
    if (TURN !== null && s.turnNumber === TURN) console.log('  ' + line(''));
    if (!q) continue;
    const pool = q.sources.find(x => x.key === 'pool');
    for (const src of q.sources) {
      if (!src.cardInstanceId || src.auto <= 0) continue;
      const card = findCardAnywhere(s, src.cardInstanceId);
      const t = title(card?.cardCode);
      if (pool && pool.max >= q.amount) {
        inc(`${t}${card && isStealth(card) ? ' (stealth)' : ''} pays, pool could`);
        if (card && isStealth(card) && TURN === null) console.log('  ' + line('<- stealth credits on a general cost'));
      }
    }
    if (!s.activeRun && after.activeRun) {
      const baker = (after.activeRun.runEffects ?? []).some((e: any) => title(e.cardCode) === 'Baker');
      if (baker) inc('Baker runs');
    }
    const msgs = (after.log ?? []).slice(s.log?.length ?? 0).map((e: any) => String(e.message ?? e));
    if (msgs.some((x: string) => x.includes('(Baker)'))) inc('Baker redirects');
  }
  console.log(`  steps ${n}, winner ${g.state.winner ?? 'none'}, turns ${g.state.turnNumber}; ${JSON.stringify(tally)}`);
}
process.exit(0);
