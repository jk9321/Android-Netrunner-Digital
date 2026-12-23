/**
 * Jeff's Corp games (tests/fixtures/human-games, config.ai === 'runner'): how often he makes each action kind the
 * Simple Corp's steps never propose (action-coverage-1220.md), per game. Measurement only.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { scoringRemoteNow } from '../../src/ai/board';

const dir = 'tests/fixtures/human-games';
const typ = (c: { cardCode: string }) => cardDef(c as never).type_code;
const total: Record<string, number> = {};
const games: Record<string, number> = {};
let n = 0;
for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  if (!report.moves?.length || report.config.ai !== 'runner') continue;
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  if (report.startsAt === 'state') s = structuredClone(report.state);
  const kinds: Record<string, number> = {};
  const k = (x: string) => (kinds[x] = (kinds[x] ?? 0) + 1);
  for (const act of report.moves as GameAction[]) {
    if (act.player === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !s.pendingPrompts.length) {
      const at = (id: string) => Object.entries(s.corp.servers).find(([, v]) => v.root.some(c => c.instanceId === id) || v.ice.some(c => c.instanceId === id));
      const sr = scoringRemoteNow(s);
      if (act.type === 'INSTALL_CARD') {
        const card = s.corp.hq.find(c => c.instanceId === act.cardInstanceId);
        const t = card ? typ(card) : '';
        const to = act.asNewRemote ? 'new' : (act.targetServerId ?? '');
        if (act.trashFirst?.length) k('1 install over a root card');
        if (t === 'agenda' && (to === 'new' || (sr && to !== sr.id))) k('2 agenda outside the scoring remote');
        if (t === 'asset' && to !== 'new') k('3 asset into an existing remote');
        if (t === 'upgrade' && to !== 'hq' && to !== sr?.id) k('4 upgrade outside scoring remote/HQ');
        if (t === 'ice' && to === 'archives') k('5 ice on Archives');
        if (act.faceUp) k('8 faceup install');
      }
      if (act.type === 'REZ_CARD') {
        const e = at(act.cardInstanceId);
        const c = e?.[1].root.find(x => x.instanceId === act.cardInstanceId) ?? e?.[1].ice.find(x => x.instanceId === act.cardInstanceId);
        const t = c ? typ(c) : '?';
        const start = s.turnStep?.kind === 'corp_turn_start';
        if (!(start && t === 'asset')) k(`6 own-turn rez: ${t}${start ? ' (turn start)' : ''}`);
      }
      if (act.type === 'ADVANCE_CARD') {
        const e = at(act.cardInstanceId);
        const c = e?.[1].root.find(x => x.instanceId === act.cardInstanceId) ?? e?.[1].ice.find(x => x.instanceId === act.cardInstanceId);
        const t = c ? typ(c) : '?';
        if (t === 'agenda' && e?.[0] !== sr?.id) k('7 advance: agenda outside the scoring remote');
        if (t !== 'agenda') k(`7 advance: ${t}`);
      }
      if (act.type === 'PURGE_VIRUS') k('purge');
    }
    try {
      s = executeAction(s, act);
    } catch {
      break;
    }
  }
  n++;
  for (const [x, v] of Object.entries(kinds)) {
    total[x] = (total[x] ?? 0) + v;
    games[x] = (games[x] ?? 0) + 1;
  }
  console.log(file, report.config.corpDeck.name, JSON.stringify(kinds));
}
console.log(`\n${n} Jeff Corp games`);
for (const x of Object.keys(total).sort()) console.log(`${x.padEnd(48)} ${total[x]} total, ${(total[x] / n).toFixed(2)}/game, in ${games[x]} games`);
