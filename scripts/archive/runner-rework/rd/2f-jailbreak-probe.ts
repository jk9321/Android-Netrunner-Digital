/**
 * R-D 3b due diligence (brief runner-rework/briefs/rd-2f-which-credits.md, R-203): on a scratch copy of src with one
 * passive hook, plays deals Normal v Normal and prints each scoreMain Jailbreak row (runnerAI.ts: successDraws x
 * RATES.drawnCard added to the best line's row): the best server, whether its line breaches (the draw only happens on a
 * successful run, 6.9.5a), and whether the row was the move the Runner took. Measurement only.
 *
 *   npx vite-node scripts/archive/runner-rework/rd/2f-jailbreak-probe.ts -- POOL=batch DEALS=1021,1671
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).filter(x => x.includes('=')).map(x => x.split('=')));
const POOL = args.POOL ?? 'batch';
const DEALS = String(args.DEALS ?? '').split(',').filter(Boolean);
const FILES: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
const G = globalThis as any;
const FROM = '      return this.onBoard(best, paidView, before) + (options.successDraws ? options.successDraws * RATES.drawnCard : 0);';
const TO = `      if (options.successDraws) (globalThis as any).__JB?.(paidView, best, options, this.onBoard(best, paidView, before));\n${FROM}`;

async function main() {
  const root = resolve('node_modules/.cache/rd-2f-jb');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  const f = join(root, 'src/ai/runnerAI.ts');
  const text = readFileSync(f, 'utf8');
  if (text.split(FROM).length !== 2) throw new Error('hook does not match once');
  writeFileSync(f, text.replace(FROM, TO));
  const m = (p: string) => import(/* @vite-ignore */ join(root, 'src', p));
  const core = await m('core/index.ts');
  const ai = await m('ai/index.ts');
  const playout = await m('ai/playout.ts');
  const read = await m('ai/runner/runLine.ts');
  const decks = await m('data/decks.ts');
  const { ALL_DECKS } = await import('../../../nsg-sample-decks');
  const { NRDB_TEST_DECKS } = await import('../../../nrdb-test-decks');
  const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const tally: Record<string, number> = {};
  const inc = (k: string) => (tally[k] = (tally[k] ?? 0) + 1);
  let pending: any[] = [];
  G.__JB = (view: any, best: any, options: any, row: number) => {
    if (!best.server) return;
    const a = read.runLine(view, best.server, options);
    pending.push({ T: view.turnNumber, server: best.server, end: a.end?.kind ?? (a.refused ? 'refused' : 'none'), row: Math.round(row * 100) / 100 });
  };
  for (const d of JSON.parse(readFileSync(FILES[POOL], 'utf8')) as any[]) {
    if (DEALS.length && !DEALS.includes(String(d.seed))) continue;
    const c = DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    const g = new playout.GameRunner(core.createInitialGameState(decks.deckGameSetup(d.seed, c, r)), { corp: ai.createAgent('corp', 'normal'), runner: ai.createAgent('runner', 'normal') });
    for (let n = 0; n < 4000 && !g.state.winner; n++) {
      const s = g.state;
      pending = [];
      if (!g.step()) break;
      if (!pending.length || s.activePlayer !== 'runner') continue;
      const act: any = g.last;
      const played = act?.type === 'PLAY_OPERATION_OR_EVENT' && core.getCardDefinition(core.findCardAnywhere(s, act.cardInstanceId)?.cardCode)?.title === 'Jailbreak';
      // the row is asked once per decision (scoreMain); a re-ask in a reply or the planner shows up as more than one
      const p = pending[pending.length - 1];
      inc(`rows ${p.end}${played ? ' played' : ''}`);
      if (p.end !== 'breach') console.log(`${POOL}:${d.seed} T${p.T} Jailbreak row: best ${p.server} ends '${p.end}', row ${p.row} + drawnCard${played ? ' (PLAYED)' : ''}`);
    }
  }
  console.log(JSON.stringify(tally));
}
main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
