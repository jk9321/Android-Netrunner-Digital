/**
 * Every card that trashes from R&D into Archives, and whether the Corp had looked at the card it trashed (rules 10.2.2b:
 * a card a player looks at stays known to that player). "looked": the card's place was in the Corp's memory of R&D
 * (rdKnowledge.ts knownToCorpInRd) just before it left; "blind": it was not (the top of R&D, unseen by both players).
 * The Runner's Archives odds read this split (R-428). The scan at the end lists the engine's sites that move an R&D card
 * facedown into Archives, so a new one is added here with its answer.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, executeAction } from '../src/core';
import { knownToCorpInRd } from '../src/core/engine/rdKnowledge';
import { answer, giveCard, installCorpForTest, keepGoing, newGame, passTurn, play, runnerInstall, scoreForTest, setIdentity, startRunnerTurn, useAbility } from './helpers';

const C = { auCo: '35046', nuvem: '34121', basalt: '34123', cultivate: '36043', melies: '36036', hedgeFund: '30075' };
const R = { esa: '33001', runningHot: '33003', nihilist: '26008', leech: '30008' };

const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const source = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return p && 'source' in p ? p.source : undefined;
};
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}
function toCorpTurn(s: GameState): GameState {
  startRunnerTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'corp_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'corp' }));
  return s;
}
function toRunnerTurn(s: GameState): GameState {
  corpTurn(s);
  s = passTurn(s);
  if (s.turnStep?.kind === 'runner_turn_start') s = keepGoing(executeAction(s, { type: 'START_TURN', player: 'runner' }));
  return s;
}
/** The R&D cards `step` moves facedown into Archives, each "looked" or "blind" by the Corp's memory just before. */
function milled(before: GameState, step: (s: GameState) => GameState): ('looked' | 'blind')[] {
  const known = new Set(knownToCorpInRd(before).map(e => e.id));
  const rd = new Set(before.corp.rd.map(c => c.instanceId));
  const was = new Set(before.corp.archives.faceDown.map(c => c.instanceId));
  const after = step(before);
  return after.corp.archives.faceDown.filter(c => rd.has(c.instanceId) && !was.has(c.instanceId)).map(c => (known.has(c.instanceId) ? 'looked' : 'blind'));
}

describe('R&D trashes into Archives: looked or blind (10.2.2b)', () => {
  it('AU Co.: the top 3 it looks at are known, so the one it trashes was looked at', () => {
    let s = newGame();
    setIdentity(s, 'corp', C.auCo);
    s.corp.identity.tokens.power = 2;
    s = toCorpTurn(s);
    expect(source(s)).toMatchObject({ cardCode: C.auCo, step: 'use' });
    s = choose(s, 'use');
    expect(source(s)).toMatchObject({ cardCode: C.auCo, step: 'trash' });
    expect(knownToCorpInRd(s).map(e => e.at)).toEqual([0, 1, 2]);
    expect(milled(s, x => pick(x, [x.corp.rd[1].instanceId]))).toEqual(['looked']);
  });

  it('Nuvem SA: trashes the top card after looking at it', () => {
    let s = newGame();
    setIdentity(s, 'corp', C.nuvem);
    corpTurn(s);
    const id = giveCard(s, 'corp', C.hedgeFund);
    s.corp.credits += 15;
    s = play(s, 'corp', id);
    expect(source(s)).toMatchObject({ cardCode: C.nuvem, step: 'look' });
    expect(milled(s, x => choose(x, 'trash'))).toEqual(['looked']);
  });

  it('Cultivate: trashes 1 of the 5 it looked at', () => {
    let s = newGame();
    corpTurn(s);
    const id = giveCard(s, 'corp', C.cultivate);
    s.corp.credits += 15;
    s = play(s, 'corp', id);
    expect(milled(s, x => pick(x, [x.corp.rd[0].instanceId]))).toEqual(['looked']);
  });

  it('Méliès U: trashes the top card it looked at', () => {
    let s = newGame();
    setIdentity(s, 'corp', C.melies);
    s.corp.rd.push(...s.corp.hq.splice(3));
    corpTurn(s, 0);
    s = executeAction(s, { type: 'END_TURN', player: 'corp' });
    s = choose(s, 'rd');
    s.corp.rd.push(...s.corp.hq.splice(0));
    startRunnerTurn(s);
    s = keepGoing(executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' }));
    for (let i = 0; i < 20 && source(s)?.cardCode !== C.melies; i++) s = keepGoing(executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' }));
    expect(source(s)).toMatchObject({ cardCode: C.melies, step: 'top' });
    expect(milled(s, x => choose(x, 'trash'))).toEqual(['looked']);
  });

  it('The Basalt Spire: trashes the top card of R&D unseen', () => {
    let s = newGame();
    s.corp.archives.faceUp.push(createCardInstance(s, C.hedgeFund));
    s = scoreForTest(s, C.basalt, 'remote-score');
    const spire = s.corp.scoreArea.find(c => c.cardCode === C.basalt)!;
    expect(milled(s, x => useAbility(x, 'corp', spire.instanceId))).toEqual(['blind']);
  });

  it('Sabotage (Esâ Afontov): the cards from the top of R&D are unseen', () => {
    let s = newGame();
    setIdentity(s, 'runner', R.esa);
    s.corp.rd.push(...s.corp.hq.splice(0)); // HQ empty: both from R&D
    startRunnerTurn(s);
    const id = giveCard(s, 'runner', R.runningHot);
    s.runner.credits += 10;
    s = play(s, 'runner', id);
    expect(source(s)).toMatchObject({ cardCode: R.esa, step: 'use' });
    expect(milled(s, x => choose(x, 'yes'))).toEqual(['blind', 'blind']);
  });

  it('The Nihilist: the Corp trashes the top card of R&D unseen', () => {
    let s = newGame();
    const n = createCardInstance(s, R.nihilist);
    n.isRezzed = true;
    s.runner.rig.resources.push(n);
    [s] = runnerInstall(s, R.leech);
    s = toRunnerTurn(s);
    s = pick(pick(choose(s, 'yes'), [n.instanceId]), [n.instanceId]);
    expect(source(s)).toMatchObject({ cardCode: R.nihilist, step: 'corp' });
    expect(milled(s, x => choose(x, 'trash'))).toEqual(['blind']);
  });

  it("the engine's sites that move an R&D card facedown into Archives are the ones above", () => {
    // Per file: the calls that trash from R&D (trashTopOfRD, the sabotage helpers) and the direct facedown pushes. A new
    // site needs a case above, with whether the Corp looked (10.2.2b), and then its count here
    const sites = /trashTopOfRD\(|resolveSabotage\(|corpTrashFromRD\(|archives\.faceDown\.push\(/g;
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
    const found = Object.fromEntries(
      walk('src/core')
        .map(f => [f.replaceAll('\\', '/'), readFileSync(f, 'utf8').match(sites)?.length ?? 0] as const)
        .filter(([, n]) => n > 0)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
    expect(found).toEqual({
      'src/core/engine/actions/prompt.ts': 1, // the Corp's hand-size discard: from HQ, chosen
      'src/core/engine/cardEffects.ts': 2, // corpTrashFromRD and its facedown push (sabotage's R&D part: blind)
      'src/core/engine/helpers.ts': 1, // an installed card trashed unrezzed: from the board
      'src/core/scripts/downfall/runner/resources.ts': 1, // The Nihilist: blind
      'src/core/scripts/effects.ts': 3, // resolveSabotage: blind from R&D
      'src/core/scripts/elevation/corp/identities.ts': 1, // AU Co.: looked
      'src/core/scripts/elevation/runner/resources.ts': 1, // Cacophony: sabotage, blind
      'src/core/scripts/liberation/corp/agendas.ts': 1, // The Basalt Spire: blind
      'src/core/scripts/liberation/corp/helpers.ts': 2, // trashTopOfRD itself
      'src/core/scripts/liberation/corp/identities.ts': 1, // Nuvem SA: looked
      'src/core/scripts/midnightSun/runner/events.ts': 1, // Chastushka: sabotage, blind
      'src/core/scripts/midnightSun/runner/hardware.ts': 1, // Marrow: sabotage, blind
      'src/core/scripts/midnightSun/runner/identities.ts': 1, // Esâ Afontov: sabotage, blind
      'src/core/scripts/midnightSun/runner/resources.ts': 1, // Avgustina Ivanovskaya: sabotage, blind
      'src/core/scripts/parhelion/runner/hardware.ts': 1, // Time Bomb: sabotage, blind
      'src/core/scripts/parhelion/runner/programs.ts': 1, // Nga: sabotage, blind
      'src/core/scripts/uprising/corp/operations.ts': 1, // Kakurenbo: turns Archives facedown, not from R&D
      'src/core/scripts/vantage/corp/identities.ts': 1, // Méliès U: looked
      'src/core/scripts/vantage/corp/operations.ts': 1, // Cultivate: looked
    });
  });
});
