import { beforeEach, describe, expect, it } from 'vitest';
import { activePrompt, cardDef, executeAction, findCardAnywhere, type GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { clearBuildTargets } from '../src/ai/valueModel';
import { answer, cont, giveCard, installIceForTest, newGame, play, runnerInstall, startRunnerTurn } from './helpers';

/**
 * R-528: where the Runner puts the cards its own card lets it place on R&D (breachWorth.ts rdPlacedAnswer). Burner (34085:
 * "Run HQ. If successful, instead of breaching HQ, reveal 3 cards in HQ at random. Add 2 of the revealed cards to the top
 * and/or bottom of R&D.") and Cataloguer (34088: "look at the top 4 cards of R&D and arrange them"). R&D is accessed from
 * the top down (rules 7.4.7a) and a run on it accesses 1 card, so an agenda is worth its place only on top, and the Corp
 * draws what is left there.
 */
const BURNER = '34085', CATALOGUER = '34088';
const PALISADE = '30072'; // ice no card of the starter rig breaks
const isAgenda = (s: GameState, id: string) => cardDef(findCardAnywhere(s, id)!).type_code === 'agenda';

beforeEach(() => clearBuildTargets());

/** The Runner's turn at Burner's first question, HQ holding just `agendas` agendas and plain cards up to 3; `clicks` left after it. */
function burnerAsked(agendas: number, clicks = 3, before: (s: GameState) => void = () => undefined): GameState {
  const s = newGame(3);
  startRunnerTurn(s);
  const cards = [...s.corp.hq, ...s.corp.rd];
  const of = (agenda: boolean) => cards.filter(c => (cardDef(c).type_code === 'agenda') === agenda);
  s.corp.hq = [...of(false).slice(0, 3 - agendas), ...of(true).slice(0, agendas)];
  s.corp.rd = cards.filter(c => !s.corp.hq.includes(c));
  s.runner.credits = 10;
  s.runner.clicks = clicks + 1;
  before(s);
  const t = cont(play(s, 'runner', giveCard(s, 'runner', BURNER)));
  expect(activePrompt(t)).toMatchObject({ kind: 'effect_cards', side: 'runner', source: { cardCode: BURNER } });
  return t;
}
/** Burner's questions answered by the Runner; the places it chose, by card. */
function place(s: GameState): { t: GameState; where: { id: string; to: string }[] } {
  const agent = createAgent('runner', 'normal');
  const where: { id: string; to: string }[] = [];
  let t = s;
  for (let p = activePrompt(t); p && 'source' in p && p.source.cardCode === BURNER; p = activePrompt(t)) {
    const a = agent.chooseAction(t);
    if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice') where.push({ id: String(p.source.data?.cardId), to: a.choice.optionId });
    t = executeAction(t, a);
  }
  return { t, where };
}

describe("Burner's answer", () => {
  it('an agenda goes on top of R&D and the plain card does not go over it', () => {
    const { t, where } = place(burnerAsked(1));
    expect(where).toHaveLength(2);
    expect(isAgenda(t, t.corp.rd[0].instanceId)).toBe(true);
    expect(where.map(w => [isAgenda(t, w.id), w.to]).sort()).toEqual([
      [false, 'bottom'],
      [true, 'top'],
    ]);
    // and the run it was put there for steals it
    const agenda = t.corp.rd[0].instanceId;
    const agent = createAgent('runner', 'normal');
    let u = t;
    for (let i = 0; i < 80 && !u.winner && u.activePlayer === 'runner'; i++) u = executeAction(u, (activePrompt(u)?.side === 'corp' ? createAgent('corp', 'normal') : agent).chooseAction(u));
    expect(u.runner.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
  });

  it('a tie goes to the bottom: with no click left for a run, a card on top is only the next draw of the Corp', () => {
    const { t, where } = place(burnerAsked(1, 0));
    expect(where.map(w => w.to)).toEqual(['bottom', 'bottom']);
    expect(t.corp.rd.slice(-2).map(c => c.instanceId).sort()).toEqual(where.map(w => w.id).sort());
  });

  it('two agendas both go on top while two runs can follow', () => {
    const { t, where } = place(burnerAsked(2));
    expect(where.map(w => w.to)).toEqual(['top', 'top']);
    expect(t.corp.rd.slice(0, 2).every(c => isAgenda(t, c.instanceId))).toBe(true);
  });

  it('an R&D no run gets into leaves nothing to put an agenda on top for', () => {
    const { where } = place(burnerAsked(1, 3, s => void (installIceForTest(s, PALISADE, 'rd'), (s.runner.credits = 2))));
    expect(where.map(w => w.to)).toEqual(['bottom', 'bottom']);
  });

  it('the answers are the same whatever the cards the Runner has not seen are', () => {
    const asked = burnerAsked(1);
    const swapped = structuredClone(asked);
    swapped.id += '-swapped';
    // the unseen cards of R&D in another order: another card on top, and another next to it
    swapped.corp.rd.reverse();
    const placed = [asked, swapped].map(s => place(s).where.map(w => [w.id, w.to]));
    expect(cardDef(asked.corp.rd[0]).code).not.toBe(cardDef(swapped.corp.rd[0]).code);
    expect(placed[0]).toEqual(placed[1]);
  });
});

describe("Cataloguer's order", () => {
  it('the agendas come first, whatever their places were', () => {
    let s = newGame(3);
    startRunnerTurn(s);
    s = runnerInstall(s, CATALOGUER)[0];
    s.runner.clicks = 4;
    s.runner.credits = 8;
    const agendas = s.corp.rd.filter(c => cardDef(c).type_code === 'agenda');
    const others = s.corp.rd.filter(c => cardDef(c).type_code !== 'agenda');
    s.corp.rd = [others[0], agendas[0], others[1], agendas[1], ...others.slice(2), ...agendas.slice(2)];
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
    for (let i = 0; i < 40 && (s.activeRun || activePrompt(s)); i++) {
      const p = activePrompt(s);
      if (p?.kind === 'effect_choice' && p.source.cardCode === CATALOGUER) s = answer(s, { kind: 'effect_choice', optionId: 'yes' });
      else s = executeAction(s, createAgent(p?.side ?? 'runner', 'normal').chooseAction(s));
    }
    expect(s.corp.rd.slice(0, 4).map(c => cardDef(c).type_code === 'agenda')).toEqual([true, true, false, false]);
  });
});
