/**
 * "The first time each turn X" is an ordinal trigger condition (rules 9.3.2b): it is met by the turn's first X in the
 * game, not the first X the card saw. A card that becomes active after that X does not take a later X for the first
 * (rules 9.6.5b; the Virtuoso example under rules 10.11.5 treats "the first time this turn" as counting from the start
 * of the turn, with the mark as the stated exception). The engine counts each condition all turn (CardScript.firstEachTurn).
 */
import { describe, expect, it } from 'vitest';
import { cardDef, createCardInstance, GameState } from '../src/core';
import { IDENTITIES_BLANK_RESOLVING } from '../src/core/engine/flags';
import { fireTrigger } from '../src/core/engine/triggers';
import { getCardScript, scriptedCardCodes } from '../src/core/scripts';
import { TriggerEvent } from '../src/core/scripts/types';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, play, run, runnerInstall, setIdentity, startRunnerTurn } from './helpers';

const KNICKKNACK = '35033';
const TELEWORK = '30027';
const TOUCHSTONE = '36021';
const LILYPAD = '34023';
const CREATIVE_COMMISSION = '30020';
const LEECH = '30008';
const MAYFLY = '30032';
const OFFWORLD = '30067';
const NICO = '30037';
const TITHE = '30073';
const DIRECT_ACCESS = '26028';

const emptyHQ = (s: GameState) => s.corp.rd.push(...s.corp.hq.splice(0));
function declineAll(s: GameState): GameState {
  for (let guard = 0; guard < 20 && s.pendingPrompts.length; guard++) {
    const p = s.pendingPrompts[0];
    if (p.kind === 'access_trash') s = answer(s, { kind: 'access_trash', trash: false });
    else if (p.kind === 'effect_choice') s = answer(s, { kind: 'effect_choice', optionId: p.options.find(o => o.id === 'no')?.id ?? p.options[p.options.length - 1].id });
    else if (p.kind === 'effect_cards') s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
    else break;
    s = keepGoing(s);
  }
  return s;
}

describe('"the first time each turn" counts the turn, not the card (rules 9.3.2b, 9.6.5b, 10.11.5)', () => {
  it('Knickknack installed after the turn\'s first run does not trigger on the second run', () => {
    let s = newGame();
    emptyHQ(s);
    [s] = runnerInstall(s, TELEWORK);
    s = declineAll(cont(run(s, 'archives')));
    expect(s.activeRun).toBeNull();
    [s] = runnerInstall(s, KNICKKNACK);
    s = run(s, 'archives');
    expect(s.pendingPrompts).toHaveLength(0);
  });

  it('Knickknack installed before any run still triggers on the turn\'s first run', () => {
    let s = newGame();
    emptyHQ(s);
    [s] = runnerInstall(s, TELEWORK);
    [s] = runnerInstall(s, KNICKKNACK);
    s = run(s, 'archives');
    expect(s.pendingPrompts[0]?.side).toBe('runner');
  });

  it('Touchstone installed after the turn\'s first event gets no credit from the second', () => {
    let s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 10;
    s = play(s, 'runner', giveCard(s, 'runner', CREATIVE_COMMISSION));
    let touchstone: string;
    [s, touchstone] = runnerInstall(s, TOUCHSTONE);
    s.runner.clicks = 2;
    s = play(s, 'runner', giveCard(s, 'runner', CREATIVE_COMMISSION));
    const card = s.runner.rig.hardware.find(c => c.instanceId === touchstone)!;
    expect(card.tokens.credit ?? 0).toBe(0);
  });

  it('LilyPAD installed after the turn\'s first program install offers no draw on the second', () => {
    let s = newGame();
    [s] = runnerInstall(s, LEECH);
    [s] = runnerInstall(s, LILYPAD);
    [s] = runnerInstall(s, MAYFLY);
    expect(s.pendingPrompts).toHaveLength(0);
  });

  it('LilyPAD installed first offers the draw on the turn\'s first program install', () => {
    let s = newGame();
    [s] = runnerInstall(s, LILYPAD);
    [s] = runnerInstall(s, LEECH);
    expect(s.pendingPrompts[0]?.side).toBe('runner');
  });

  it('every scripted "first time each turn" card names its condition, unless it reads a turn-wide count already', () => {
    // These read a turn-wide count of their own, or the occurrence is the card's own. Identities count too: Direct Access
    // takes their abilities for a run.
    const exempt = new Set([
      '30013', // Docklands Pass: TurnFlag.hqBreaches
      '30034', // Verbal Plasticity: TurnFlag.basicDraws
      '34041', // Front Company: its first-run blocker reads runsThisTurn; its Archives trigger is counted
      '35057', // Nebula Talent Management: TurnFlag.operationsPlayed
      '36056', // Sacrifice Zone Expansion: "you advance this agenda", an occurrence of this card only
    ]);
    const missing = scriptedCardCodes().filter(code => {
      const def = cardDef({ cardCode: code } as never);
      const text = (def as { text?: string }).text ?? '';
      return /first time (?:each turn|[^.]*during each of (?:their|your) turns)/i.test(text) && !exempt.has(code) && !getCardScript(code)?.firstEachTurn;
    });
    expect(missing).toEqual([]);
  });
});

describe('an occurrence while the card had no abilities still counts (rules 9.1.9a, 9.6.5b)', () => {
  const PALISADE = '30072';
  const HEDGE_FUND = '30075';
  const other = (s: GameState) => s.corp.hq[0];
  const ENDED: [string, string, 'corp' | 'runner', 'corp' | 'runner', (s: GameState) => TriggerEvent][] = [
    ['Synapse Global', '35058', 'corp', 'runner', () => ({ type: 'tags_removed', count: 1 })],
    ['The Zwicky Group', '35069', 'corp', 'corp', s => ({ type: 'credits_gained', side: 'corp', amount: 4, source: createCardInstance(s, HEDGE_FUND) })],
    ['Epiphany Analytica', '34048', 'corp', 'runner', s => ({ type: 'runner_trashed_corp_card', card: other(s), wasInstalled: false, wasRezzed: false })],
    ['Nuvem SA', '34121', 'corp', 'corp', () => ({ type: 'rd_trashed', count: 1 })],
    ['Editorial Division', '36046', 'corp', 'runner', () => ({ type: 'bad_publicity_taken', count: 1 })],
    ['René "Loup" Arcemont', '30001', 'runner', 'runner', s => ({ type: 'trashed_on_access', card: other(s) })],
    ['Reality Plus', '30051', 'corp', 'runner', () => ({ type: 'tags_taken', count: 1 })],
  ];
  const board = (code: string, side: 'corp' | 'runner', active: 'corp' | 'runner') => {
    const s = newGame();
    setIdentity(s, side, code);
    s.activePlayer = active;
    return s;
  };
  /** What an ability shows: a question, a counter on the identity, either side's credits. */
  const mark = (s: GameState) => [s.pendingPrompts.length, s.corp.identity.tokens.power ?? 0, s.corp.credits, s.runner.credits];

  it.each(ENDED)('%s reacts to the first of the turn, not to the second after a first it could not see', (_name, code, side, active, event) => {
    const seen = board(code, side, active);
    const before = mark(seen);
    fireTrigger(seen, event(seen));
    expect(mark(seen)).not.toEqual(before);

    const blanked = board(code, side, active);
    blanked.turnFlags[IDENTITIES_BLANK_RESOLVING] = 1;
    fireTrigger(blanked, event(blanked));
    delete blanked.turnFlags[IDENTITIES_BLANK_RESOLVING];
    fireTrigger(blanked, event(blanked));
    expect(mark(blanked)).toEqual(before);
  });

  it('Epiphany Analytica counts steals and trashes together', () => {
    const s = board('34048', 'corp', 'runner');
    fireTrigger(s, { type: 'agenda_stolen', card: other(s) });
    fireTrigger(s, { type: 'runner_trashed_corp_card', card: other(s), wasInstalled: false, wasRezzed: false });
    expect(s.corp.identity.tokens.power).toBe(1);
  });

  it('Epiphany Analytica gets no counter for a trash after a steal during Direct Access', () => {
    let s = newGame();
    setIdentity(s, 'corp', '34048');
    emptyHQ(s);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    installCorpForTest(s, NICO, 'remote-2', true);
    startRunnerTurn(s);
    s.runner.credits = 20;
    s = play(s, 'runner', giveCard(s, 'runner', DIRECT_ACCESS));
    s = keepGoing(answer(s, { kind: 'effect_choice', optionId: 'remote-1' }));
    s = cont(s);
    expect(s.runner.scoreArea).toHaveLength(1);
    s = declineAll(s);
    expect(s.activeRun).toBeNull();
    s = cont(run(s, 'remote-2'));
    s = keepGoing(answer(s, { kind: 'access_trash', trash: true }));
    expect(s.corp.servers['remote-2']?.root ?? []).toHaveLength(0);
    expect(s.corp.identity.tokens.power ?? 0).toBe(0);
  });

  it('Ryō gets nothing from the second such run when the first came while blanked', () => {
    let s = newGame();
    setIdentity(s, 'runner', '35001');
    startRunnerTurn(s);
    installIceForTest(s, TITHE, 'hq');
    s.runner.grip.push(...s.runner.stack.splice(0, 5));
    s.turnFlags[IDENTITIES_BLANK_RESOLVING] = 1;
    s = declineAll(cont(cont(cont(run(s, 'hq')))));
    delete s.turnFlags[IDENTITIES_BLANK_RESOLVING];
    expect(s.activeRun).toBeNull();
    s = cont(cont(cont(run(s, 'hq'))));
    expect(s.log.filter(e => e.message.includes('Phoenix'))).toHaveLength(0);
  });

  it('Aggressive Trendsetting scored after the turn\'s first trash does not react to the second', () => {
    const trash = (s: GameState): TriggerEvent => ({ type: 'runner_trashed_corp_card', card: other(s), wasInstalled: true, wasRezzed: true });
    const agenda = (s: GameState) => {
      const c = createCardInstance(s, '35037');
      s.corp.scoreArea.push(c);
    };
    const late = newGame();
    startRunnerTurn(late);
    fireTrigger(late, trash(late));
    agenda(late);
    fireTrigger(late, trash(late));
    expect(late.pendingPrompts).toHaveLength(0);

    const inTime = newGame();
    startRunnerTurn(inTime);
    agenda(inTime);
    fireTrigger(inTime, trash(inTime));
    expect(inTime.pendingPrompts[0]?.side).toBe('runner');
  });

  it("A Teia reacts to the Corp's first remote install on the Runner's turn too (\"each turn\")", () => {
    const s = newGame();
    setIdentity(s, 'corp', '34039');
    startRunnerTurn(s);
    giveCard(s, 'corp', NICO);
    const ice = installIceForTest(s, PALISADE, 'remote-1', false);
    fireTrigger(s, { type: 'installed', card: s.corp.servers['remote-1'].ice.find(c => c.instanceId === ice)! });
    expect(s.pendingPrompts[0]?.side).toBe('corp');
  });
});
