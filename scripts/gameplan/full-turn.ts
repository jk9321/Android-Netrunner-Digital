/**
 * Corp gameplan probe: the FULL 1x planner Corp (createAgent('corp', 'normal'), look-ahead on) plays from a saved human
 * game's board (GAME, AT as order.ts) for TURNS Corp turns (default 1), each Corp action printed, the Normal Runner
 * playing between them (its runs printed). HQ's agendas and each server at each Corp turn's end.
 *   GAME=tests/fixtures/human-games/report-114.json AT=200 TURNS=2 npx vite-node scripts/gameplan/full-turn.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';

const saved = JSON.parse(readFileSync(process.env.GAME as string, 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
if (saved.startStops) s = { ...s, stops: saved.startStops };
const at = Number(process.env.AT ?? saved.moves.length);
for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
const corp = createAgent('corp', 'normal');
const runner = createAgent('runner', 'normal');
const all = (x: GameState) => [...x.corp.hq, ...Object.values(x.corp.servers).flatMap(v => [...v.ice, ...v.root]), ...x.runner.grip];
const name = (x: GameState, id?: string) => {
  const c = all(x).find(k => k.instanceId === id);
  return c ? cardDef(c).title : id ?? '';
};
const say = (x: GameState, a: GameAction) => {
  const b = a as { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean; serverId?: string };
  const to = b.targetServerId ? ' ->' + b.targetServerId : b.asNewRemote ? ' ->new' : '';
  return a.type + ' ' + name(x, b.cardInstanceId) + to + (b.serverId ? ' @' + b.serverId : '');
};
const turns = Number(process.env.TURNS ?? 1);
let done = 0;
for (let step = 0; step < 3000 && !s.winner && done < turns; step++) {
  const prompt = activePrompt(s);
  let side: 'corp' | 'runner' = prompt?.player ?? s.activePlayer;
  if (!getLegalActions(s, side).length) side = side === 'corp' ? 'runner' : 'corp';
  if (!getLegalActions(s, side).length) break;
  const wasCorpTurn = s.activePlayer === 'corp';
  const a = (side === 'corp' ? corp : runner).chooseAction(structuredClone(s));
  if (side === 'corp' && wasCorpTurn) console.log('T' + s.turnNumber + ' c' + s.corp.clicks + ' $' + s.corp.credits + '  ' + say(s, a));
  else if (side === 'runner' && a.type.includes('RUN')) console.log('   runner ' + say(s, a));
  s = executeAction(s, a);
  if (wasCorpTurn && s.activePlayer === 'runner') {
    done++;
    const agendas = s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').map(c => cardDef(c).title);
    const servers = Object.entries(s.corp.servers).map(([id, v]) => id + ':' + v.ice.length + 'i/' + (v.root.map(c => cardDef(c).title).join('+') || '-')).join(' ');
    console.log('  end: HQ agendas [' + agendas.join(', ') + '] ' + servers);
  }
}
