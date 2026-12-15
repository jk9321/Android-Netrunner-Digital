import { describe, expect, it } from 'vitest';
import { GameState, cardDef } from '../src/core';
// The walk readers' ports (runnerPorts.ts) are filled as src/ai loads (R-C1 W2)
import '../src/ai';
import { answerPrompt } from '../src/ai/prompts';
import { cont, installCorpForTest, newGame, rezForTest, run, startRunnerTurn } from './helpers';

/**
 * Jeff's bug report (issue #5, 2026-11-02; BANGUN vs MuslihaT, Hard Runner): on turn 1 the Runner paid
 * 2 of its 5 credits to trash a Spin Doctor that had already drawn its 2 cards, with nothing in Archives
 * to shuffle back, and late in games it hardly ever trashed one. Its worth counted the draw it had
 * already made. A rezzed Spin Doctor is worth only what it can still shuffle back from Archives.
 */
const SPIN = '30053';

function accessSpinDoctor(archived: number, faceUpAgenda = false): GameState {
  let s = newGame();
  const id = installCorpForTest(s, SPIN, 'remote-1');
  s = rezForTest(s, id);
  for (let i = 0; i < archived; i++) {
    const card = s.corp.rd.shift()!;
    s.corp.archives.faceDown.push(card);
  }
  if (faceUpAgenda) {
    const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
    s.corp.rd.splice(s.corp.rd.indexOf(agenda), 1);
    agenda.faceUp = true;
    s.corp.archives.faceUp.push(agenda);
  }
  startRunnerTurn(s);
  s.runner.credits = 5;
  s = cont(run(s, 'remote-1'));
  return s;
}

const trashes = (s: GameState): boolean => {
  const action = answerPrompt(s, 'runner');
  if (action.type !== 'RESOLVE_PROMPT') return false;
  return action.choice.kind === 'access_trash' && action.choice.trash;
};

describe('a spent Spin Doctor (plan.spentSpinDoctor, bug report #5)', () => {
  it('is left alone with Archives empty', () => {
    expect(trashes(accessSpinDoctor(0))).toBe(false);
  });

  // What the report is about: a Spin Doctor that can put an agenda back into R&D. An agenda faceup in Archives is open
  // to the Runner (its type is read, as the Corp's own cards are), so the Runner pays to trash the Spin Doctor
  it('is trashed once Archives holds an agenda it could shuffle back (faceup, open to the Runner)', () => {
    expect(trashes(accessSpinDoctor(0, true))).toBe(true);
  });

  // Facedown cards in an open Archives are the Corp's chosen discards, an agenda at the measured Archives share
  // (hiddenPool.ts archivesAgendaShare: the pool's central odds x 0.05, 0.010 here; the odds re-count found 1.0% of
  // 23,411 such cards agendas), so six of them leave the spent Spin Doctor worth 1.17 to the Runner (10.12 when each
  // read the pool's root-kind share, 0.43) and it keeps its 2 credits
  it('is left alone with six facedown cards in an open Archives', () => {
    expect(trashes(accessSpinDoctor(6))).toBe(false);
  });
});
