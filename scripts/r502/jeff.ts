/** The plan plays Jeff's turns from his boards: bun scripts/r502/jeff.ts <report> <from> <to> */
import { readFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout'; import { Plan } from './plan';
/* eslint-disable @typescript-eslint/no-explicit-any */
const [rep, lo, hi] = process.argv.slice(2).map(Number); const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${rep}.json`, 'utf8'));
let x: any = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }; let turn = 0; const seen: any[] = [x];
const T = (s: any, id: string) => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : id; };
for (const m of r.moves) {
  if (x.activePlayer === 'runner') seen.push(x);
  if (x.activePlayer === 'runner' && x.turnNumber !== turn && x.runner.clicks > 0 && !x.activeRun && !activePrompt(x) && m.player === 'runner') { turn = x.turnNumber;
    if (turn >= lo && turn <= hi) { const p: any = new Plan(); seen.forEach(s => p.see(s)); const t0 = performance.now();
      const g: any = new GameRunner({ ...x, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: p }); const did: string[] = []; let n = 0;
      while (!g.state.winner && g.state.turnNumber === turn && g.state.activePlayer === 'runner' && n++ < 400) { const b = g.state; if (!g.step()) break; const l = g.last; if (l.player !== 'runner') continue; const run = b.activeRun ? '*' : '';
        if (l.type === 'RESOLVE_PROMPT') { const c = l.choice; if (c.kind === 'effect_cards') did.push(run + '>' + c.cardInstanceIds.map((i: string) => T(b, i)).join('+') + (c.trashFirst?.length ? ' trashing ' + c.trashFirst.map((i: string) => T(b, i)).join('+') : '')); else if (c.kind === 'effect_choice') did.push(run + '>' + T(b, c.optionId)); }
        else if (!['CONTINUE_RUN', 'BREAK_SUBROUTINE', 'BOOST_BREAKER', 'END_TURN'].includes(l.type)) did.push(run + ({ GAIN_CREDIT: 'credit', DRAW_CARD: 'draw', INITIATE_RUN: 'RUN ' + l.targetServerId, INSTALL_CARD: 'install ' + T(b, l.cardInstanceId) + (l.hostInstanceId ? '@' + T(b, l.hostInstanceId) : '') + (l.trashFirst?.length ? ' trashing ' + l.trashFirst.map((i: string) => T(b, i)).join('+') : ''), PLAY_OPERATION_OR_EVENT: 'play ' + T(b, l.cardInstanceId), USE_ABILITY: 'use ' + T(b, l.cardInstanceId) } as any)[l.type]); }
      const z = g.state; console.log(`#${rep} T${turn} +${z.runner.score - x.runner.score} cr ${x.runner.credits}>${z.runner.credits} ${z.winner ?? ''} ${Math.round(performance.now() - t0)} ms: ${did.join(', ')} | ${JSON.stringify(p.stats)}`); } }
  x = executeAction(x, m);
}
