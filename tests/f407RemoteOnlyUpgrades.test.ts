import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, createCardInstance, createInitialGameState, executeAction, getLegalActions, isLegalAction, type GameAction, type GameState } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { corpEffect } from '../src/ai/effectValues';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// An upgrade whose every ability needs an agenda or another card in its own server's root has no effect in a central,
// whose root holds upgrades only (rule 4.6.6e): the Corp never installs it in HQ and never pays to rez it there
// (CardAI noEffectInCentral).
const MALAPERT = '30066';
const REMOTE_ONLY = { 'Malapert Data Vault': MALAPERT, 'Djupstad Grid': '33102', 'Vladisibirsk City Grid': '33056', 'Hype Machine': '36055' };
const code = (title: string) => ALL_CARDS.find(c => c.title === title)!.code;

const report = JSON.parse(readFileSync(new URL('./fixtures/bug-report-152-malapert-hq.json', import.meta.url), 'utf8'));
/** Jeff's game #152 just before move `at`. */
function boardAt(at: number): GameState {
  let s: GameState = { ...createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck)), stops: report.startStops };
  for (const m of report.moves.slice(0, at) as GameAction[]) s = executeAction(s, m);
  return s;
}
const inHq = (s: GameState, a: GameAction) =>
  a.type === 'INSTALL_CARD' && a.targetServerId === 'hq' && cardDef(s.corp.hq.find(c => c.instanceId === a.cardInstanceId)!).type_code === 'upgrade';

/** A Corp turn with every server iced and money to spare, whose hand is one upgrade; `remote`: the scoring remote's root. */
function oneUpgrade(card: string, remote?: string[]): GameState {
  const s = newGame();
  for (const id of ['hq', 'rd', 'archives']) for (let i = 0; i < 3; i++) installIceForTest(s, '33043', id);
  if (remote) {
    for (let i = 0; i < 4; i++) installIceForTest(s, '33043', 'remote-9');
    for (const c of remote) installCorpForTest(s, c, 'remote-9', true);
  }
  s.corp.hq = [createCardInstance(s, card)];
  s.corp.credits = 20;
  return s;
}
const rulesPick = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));

describe('an upgrade that works only in a remote stays off HQ', () => {
  it("#152 T2: neither Malapert goes to HQ, at any click of the turn", () => {
    let s = boardAt(22);
    expect(s.corp.hq.filter(c => c.cardCode === MALAPERT)).toHaveLength(2);
    const agent = createAgent('corp', 'normal');
    while (s.activePlayer === 'corp' && s.corp.clicks > 0) {
      const a = agent.chooseAction(structuredClone(s))!;
      expect(inHq(s, a)).toBe(false);
      s = executeAction(s, a);
    }
  });

  it('#152 T2, the Runner runs HQ: a Malapert there is not rezzed', () => {
    const s = boardAt(30);
    const rez = report.moves[30] as GameAction;
    expect(rez.type).toBe('REZ_CARD');
    expect(isLegalAction(s, rez)).toBe(true);
    const agent = createAgent('corp', 'normal');
    expect(agent.chooseRez!(structuredClone(s), s.corp.servers.hq.root)).not.toMatchObject({ type: 'REZ_CARD' });
  });

  it.each(Object.entries(REMOTE_ONLY))('%s is held with no scoring remote', (_title, card) => {
    const s = oneUpgrade(card);
    expect(getLegalActions(s, 'corp').some(a => inHq(s, a))).toBe(true);
    expect(inHq(s, rulesPick(s))).toBe(false);
  });

  it('a second Malapert is held while the first is in the scoring remote', () => {
    const s = oneUpgrade(MALAPERT, [MALAPERT]);
    expect(inHq(s, rulesPick(s))).toBe(false);
  });

  it.each(['Manegarm Skunkworks', 'AMAZE Amusements'])('%s still goes to HQ with no scoring remote', title => {
    const s = oneUpgrade(code(title));
    expect(inHq(s, rulesPick(s))).toBe(true);
  });
});

/** Upgrades whose text reads "the root of this server" (or its cards) and still act in a central, each with why. */
const ACTS_IN_CENTRAL: Record<string, string> = {
  '35082': 'Mahkota Langit Grid: its credits also rez the ice protecting its server',
  '34038': 'Vovô Ozetti: it lowers the rez cost of the ice protecting its server, and moves itself as the turn ends',
  '33126': 'Yakov Erikovich Avdakov: it pays for a trashed card protecting its server, and for itself',
};

describe('the noEffectInCentral fact', () => {
  const upgrades = ALL_CARDS.filter(c => c.type_code === 'upgrade');

  it('is carried by these cards, each worth nothing in a central', () => {
    const marked = upgrades.filter(c => CARDS[c.code]?.noEffectInCentral);
    expect(marked.map(c => c.title).sort()).toEqual(Object.keys(REMOTE_ONLY).sort());
    for (const c of marked) {
      expect(CARDS[c.code].value?.upgrade?.[1], c.title).toBeLessThanOrEqual(0);
      expect(corpEffect(newGame(), c.code)?.upgrade?.[1], c.title).toBeLessThanOrEqual(0);
    }
  });

  it('is carried by every upgrade that reads its own root and may go in a central, or the card is listed with a reason', () => {
    const missing = upgrades
      .filter(c => /root of this server/i.test(c.stripped_text ?? '') && !/^(remote|central) server only/i.test(c.stripped_text ?? ''))
      .filter(c => !CARDS[c.code]?.noEffectInCentral && !ACTS_IN_CENTRAL[c.code])
      .map(c => `${c.code} ${c.title}: ${c.stripped_text}`);
    expect(missing).toEqual([]);
  });
});
