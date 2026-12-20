/**
 * R-D 2d due diligence (brief runner-rework/briefs/rd-2d-bypass-facts.md): replays a human file to a named Runner turn
 * and prints, for one server, the Corp's hold (serverHold) on the Corp's last main-phase board before that turn
 * ('runnerTurn', as the deciding Corp reads it), on the Runner's turn start, and on each board of the named run under way
 * ('thisRun'), with the rig (hosted cards and counters) and the server's ice. Measurement only.
 *
 *   ARGS="FILE=report-43 T=14 SERVER=hq" npx vite-node scripts/runner-rework/rd-2d/probe.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import '../../../src/ai'; // the AI entry: loads the Corp side and the oracle's play-out
import { readFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction, type GameAction, type GameState } from '../../../src/core';
import { serverHold } from '../../../src/ai/corp/hold';
import { inDecision } from '../../../src/ai/handValues';
import { asSide } from '../../../src/ai/pricing';
import { corpDecisionView } from '../../../src/ai/turnPlanner';
import { deckGameSetup } from '../../../src/data/decks';
import { readArgs } from '../../untangle/trees';

readArgs();
const FILE = process.env.FILE ?? 'report-43';
const T = Number(process.env.T ?? 14);
const SERVER = process.env.SERVER ?? 'hq';
const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${FILE}.json`, 'utf8'));
let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
if (report.startStops) s = { ...s, stops: report.startStops };
const moves = report.moves as GameAction[];

const hold = (st: GameState, when: 'runnerTurn' | 'thisRun') => {
  const view = st.activePlayer === 'corp' && !st.activeRun ? corpDecisionView(st) : st;
  return asSide('corp', () => inDecision(view, 'corp', () => serverHold(view, SERVER, { when })));
};
const title = (c: any) => cardDef(c).title;
const rig = (st: GameState) =>
  Object.values(st.runner.rig as any)
    .flat()
    .map((c: any) => `${title(c)}${c.tokens && Object.keys(c.tokens).length ? JSON.stringify(c.tokens) : ''}${(c.hostedCards ?? []).length ? `[hosts ${c.hostedCards.map(title).join(',')}]` : ''}`);
const ice = (st: GameState) => (st.corp.servers[SERVER]?.ice ?? []).map((c: any) => `${title(c)}${c.isRezzed ? '' : '(unrezzed)'}${(c.hostedCards ?? []).length ? `[hosts ${c.hostedCards.map(title).join(',')}]` : ''}`);
const show = (what: string, st: GameState, when: 'runnerTurn' | 'thisRun') => {
  const h = hold(structuredClone(st), when);
  console.log(`${what} T${st.turnNumber} ${st.activePlayer} run ${st.activeRun ? `${st.activeRun.server}/${st.activeRun.phase} enc ${st.activeRun.icePosition}` : '-'}: ${when} holds ${h.holds} need ${h.need} budget ${h.budget} rez ${JSON.stringify(h.rez ?? [])}`);
};

let lastCorp: GameState | null = null;
let shownStart = false;
let runs = 0;
for (let i = 0; i < moves.length; i++) {
  const corpMain = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !(s as any).turnStep;
  if (s.turnNumber === T && corpMain) lastCorp = s;
  if (s.turnNumber === T && s.activePlayer === 'runner' && !shownStart) {
    shownStart = true;
    if (lastCorp) {
      console.log(`rig: ${rig(lastCorp).join('; ')} | grip ${lastCorp.runner.grip.map(title).join(', ')} | credits ${lastCorp.runner.credits}`);
      console.log(`${SERVER} ice (outermost last): ${ice(lastCorp).join(', ')}`);
      show("Corp's last board", lastCorp, 'runnerTurn');
    }
    console.log(`turnStep ${JSON.stringify((s as any).turnStep)} prompt ${JSON.stringify(activePrompt(s) ?? null).slice(0, 100)}`);
    show("Runner turn start", s, "runnerTurn");
  }
  if (s.turnNumber === T && s.activeRun?.server === SERVER && runs < 1) {
    show('run under way', s, 'thisRun');
    console.log(`   effects ${JSON.stringify(s.activeRun.runEffects)} event ${s.activeRun.eventCode} prompt ${JSON.stringify(activePrompt(s) ?? null).slice(0, 160)}`);
  }
  const was = !!s.activeRun;
  s = executeAction(s, moves[i]);
  if (was && !s.activeRun && s.turnNumber === T) runs++;
  if (s.turnNumber > T) break;
}
const log = ((s as any).log ?? []).map((e: any) => String(e.message ?? e.text ?? e));
console.log(log.filter((_: string, k: number) => k > log.length - 30).join('\n'));
