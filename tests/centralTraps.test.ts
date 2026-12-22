/**
 * R-181 (R-C1 CP2 fix round F1, brief runner-rework/briefs/rc1-cp2-f1-central-traps.md rev 1; CP2 exploit hunt finding 1,
 * red team adversarial/2026-12-01-rc1-cp2-f1): a trap accessed in HQ or R&D, or a rezzed root card that hurts on access,
 * is priced by what it does there (accessPrices.ts trapCost, centralTraps; effectValues.ts accessHit), and the extra-access
 * answers (Mary, Rotary) read the same price (extraAccessWorth). Rules: 10.4.4 (more damage than the grip flatlines), 7.3.4
 * (every candidate is accessed), 7.3.5b (an additional access applies as the breach begins), 7.4.7a (R&D from the top
 * down), 10.2.2b and 1.12.3 (what the Runner saw stays known).
 */
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, Prompt, activePrompt, cardDef, createCardInstance } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { extraAccessWorth, serverValue } from '../src/ai/breachWorth';
import { accessDamage, accessHit, agendaOdds } from '../src/ai/effectValues';
import { asSide } from '../src/ai/synergy';
import { cont, newGame, run, setIdentity, startRunnerTurn } from './helpers';

const BYTE = '35050'; // "anywhere except in Archives, you may pay 4 credits. If you do, give the Runner 1 tag and do 3 net damage."
const URTICA = '30045'; // "while it is installed, do 2 net damage plus 1 net damage for each hosted advancement counter."
const BEHOLD = '34051'; // "anywhere except in Archives, you may pay 4 credits to give them 2 tags."
const ESCA = '36038'; // "they lose 1 credit. If they are tagged, do 1 net damage."
const ANGELIQUE = '34063'; // Threat 3 -> ... Do 1 meat damage. "while it is rezzed, you may pay 2 credits to do 2 meat damage."
const MARY = '34093';
const MERCURY = '34010'; // Once per turn: breaching HQ or R&D with no subroutine broken that run, you may access 1 additional card
const ROTARY = '36014';
const SURE_GAMBLE = '30063';
const NOT_TRAP = '30055'; // a Corp non-trap, non-agenda (runnerPrices.test.ts)

const isTrapCode = (c: CardInstance) => /ambush|hostile/i.test(cardDef(c).keywords ?? '') && cardDef(c).type_code === 'asset';

/**
 * The hunt's board (probes/pbyte.ts): Runner grip 2, 5 credits, 4 clicks; Corp `corpCredits`; `bytes` Byte! in R&D in
 * place of non-agendas (the first one on top with `top`); no other trap anywhere hidden.
 */
function huntBoard(opts: { bytes?: number; corpCredits?: number; grip?: number; top?: boolean; code?: string } = {}): GameState {
  const { bytes = 3, corpCredits = 6, grip = 2, top = false, code = BYTE } = opts;
  const s = newGame(3);
  startRunnerTurn(s);
  s.runner.grip = [];
  for (let i = 0; i < grip; i++) s.runner.grip.push(createCardInstance(s, SURE_GAMBLE));
  s.runner.credits = 5;
  s.runner.clicks = 4;
  s.corp.credits = corpCredits;
  for (const z of [s.corp.hq, s.corp.rd]) for (let i = 0; i < z.length; i++) if (isTrapCode(z[i])) z[i] = { ...z[i], cardCode: NOT_TRAP };
  let placed = 0;
  for (let i = top ? 0 : 1; i < s.corp.rd.length && placed < bytes; i++) {
    if (cardDef(s.corp.rd[i]).type_code === 'agenda') continue;
    s.corp.rd[i] = { ...s.corp.rd[i], cardCode: code };
    placed++;
  }
  return s;
}

const value = (s: GameState, server: string) => asSide('runner', () => serverValue(s, server, 0));
const runsServer = (s: GameState, server: string): boolean => {
  const top = (createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): { score: number; action: { type: string; targetServerId?: string } }[] }).rankMainActions(s)[0];
  return top.action.type === 'INITIATE_RUN' && top.action.targetServerId === server;
};

describe('R-181: the access sentence, read by zone (accessHit)', () => {
  it('reads each trap where it springs', () => {
    const s = huntBoard({ bytes: 0 });
    expect(accessHit(s, BYTE, 0, 'rd')).toEqual({ damage: 3, tags: 1, credits: 0 });
    expect(accessHit(s, BYTE, 0, 'archives')).toEqual({ damage: 0, tags: 0, credits: 0 });
    expect(accessHit(s, BEHOLD, 0, 'hq')).toEqual({ damage: 0, tags: 2, credits: 0 });
    expect(accessDamage(s, URTICA, 1, 'remote')).toBe(3);
    expect(accessDamage(s, URTICA, 0, 'rd')).toBe(0);
    expect(accessHit(s, ESCA, 0, 'archives')).toEqual({ damage: 0, tags: 0, credits: 1 });
    s.runner.tags = 1;
    expect(accessHit(s, ESCA, 0, 'hq')).toEqual({ damage: 1, tags: 0, credits: 1 });
  });
  it("Angelique: the access sentence's 2 meat while rezzed, not her Threat ability's 1; nothing the Corp can't pay", () => {
    const s = huntBoard({ bytes: 0 });
    expect(accessDamage(s, ANGELIQUE, 0, 'rezzed')).toBe(2);
    expect(accessDamage(s, ANGELIQUE, 0, 'remote')).toBe(0);
    s.corp.credits = 1;
    expect(accessDamage(s, ANGELIQUE, 0, 'rezzed')).toBe(0);
  });
});

describe('R-181: HQ and R&D priced with the traps in them (CP2 hunt finding 1)', () => {
  it("the hunt's board: R&D with Byte! unseen is worth less than with none, at grip 2 with the Corp at 4+; equal at 3", () => {
    expect(value(huntBoard(), 'rd')).toBeLessThan(value(huntBoard({ bytes: 0 }), 'rd'));
    expect(value(huntBoard({ corpCredits: 4 }), 'rd')).toBeLessThan(value(huntBoard({ bytes: 0, corpCredits: 4 }), 'rd'));
    expect(value(huntBoard({ corpCredits: 3 }), 'rd')).toBe(value(huntBoard({ bytes: 0, corpCredits: 3 }), 'rd'));
  });

  it("the hunt's board played: the Normal Runner does not run R&D or HQ into 3 unseen Byte! at grip 2", () => {
    const s = huntBoard({ top: true });
    expect(runsServer(s, 'rd')).toBe(false);
    expect(runsServer(s, 'hq')).toBe(false);
    // With no Byte! the same board runs (the hunt's ranking: run HQ or R&D first)
    const t = huntBoard({ bytes: 0 });
    expect(runsServer(t, 'rd') || runsServer(t, 'hq')).toBe(true);
  });

  it('Byte! known on top of R&D (a mark; no other trap anywhere): the Runner does not run R&D at grip 2', () => {
    const s = huntBoard({ bytes: 1, top: true });
    s.corp.rdKnownToRunner = [{ id: s.corp.rd[0].instanceId, code: BYTE, lo: 0, hi: 0 }];
    expect(value(s, 'rd')).toBeLessThan(0); // a known card
    expect(runsServer(s, 'rd')).toBe(false);
  });

  it('the HQ twin: Byte! unseen in HQ, and Byte! the Runner saw in HQ, lower HQ at grip 2', () => {
    const none = huntBoard({ bytes: 0 });
    const unseen = huntBoard({ bytes: 0 });
    unseen.corp.hq[0] = { ...unseen.corp.hq[0], cardCode: BYTE };
    expect(value(unseen, 'hq')).toBeLessThan(value(none, 'hq'));
    // Seen in HQ: a sure trap, at its share of the hand
    const seen = huntBoard({ bytes: 0 });
    seen.corp.hq[0] = { ...seen.corp.hq[0], cardCode: BYTE };
    revealInHand(seen, 'corp', [seen.corp.hq[0]]);
    const noneSeen = huntBoard({ bytes: 0 });
    revealInHand(noneSeen, 'corp', [noneSeen.corp.hq[0]]);
    expect(value(seen, 'hq')).toBeLessThan(value(noneSeen, 'hq'));
  });

  it('Urtica Cipher in R&D prices nothing there ("while it is installed")', () => {
    expect(value(huntBoard({ code: URTICA, grip: 1 }), 'rd')).toBe(value(huntBoard({ bytes: 0, grip: 1 }), 'rd'));
  });

  it('hidden information (red team M11): re-dealing the hidden cards between HQ and R&D changes no price', () => {
    const s = huntBoard();
    const t = structuredClone(s);
    // Swap a Byte! in R&D with a non-trap in HQ, and reverse R&D's order: no marks, so nothing the Runner knows moves
    const at = t.corp.rd.findIndex(c => c.cardCode === BYTE);
    const [b] = t.corp.rd.splice(at, 1);
    const [h] = t.corp.hq.splice(0, 1, b);
    t.corp.rd.splice(at, 0, h);
    t.corp.rd.reverse();
    for (const server of ['hq', 'rd']) expect(value(t, server)).toBe(value(s, server));
  });
});

describe('R-181 (red team S2): a rezzed root card that hurts on access', () => {
  // The red team's probe (probes/pang.ts): Angelique rezzed in HQ's root, Corp at 6, grip 1: HQ read 38.31 and was run
  const angelique = (grip: number, corpCredits = 6) => {
    const s = huntBoard({ bytes: 0, grip, corpCredits });
    const a = createCardInstance(s, ANGELIQUE);
    a.isRezzed = true;
    a.faceUp = true;
    s.corp.servers.hq.root.push(a);
    return s;
  };
  it('at grip 1 HQ is priced below the board without her, and the Runner does not run HQ', () => {
    const s = angelique(1);
    expect(value(s, 'hq')).toBeLessThan(value(huntBoard({ bytes: 0, grip: 1 }), 'hq'));
    expect(value(s, 'hq')).toBeLessThan(0);
    expect(runsServer(s, 'hq')).toBe(false);
  });
  it('with the Corp unable to pay 2 she is only a trash', () => {
    expect(value(angelique(1, 1), 'hq')).toBeGreaterThan(0);
  });
});

describe('R-181 (red team M4): the extra-access answers read the access price', () => {
  const ask = (code: string, step: string) => ({ kind: 'effect_choice', source: { cardCode: code, step } }) as unknown as Prompt;
  const answerOf = (code: string, step: string, s: GameState) =>
    asSide('runner', () => CARDS[code].promptAnswer!({ state: s, side: 'runner', prompt: ask(code, step)}));

  it("Mary declines the extra R&D card at the hunt's board and takes it with no trap unseen", () => {
    expect(answerOf(MARY, 'extra', huntBoard())).toEqual({ kind: 'effect_choice', optionId: 'no' });
    expect(answerOf(MARY, 'extra', huntBoard({ bytes: 0 }))).toEqual({ kind: 'effect_choice', optionId: 'yes' });
  });

  it("Mary in a breach: the next R&D position (7.3.5b, 7.4.7a), a known Byte! there declined", () => {
    // R&D breached for 2 (the run's extra access), Mary installed: her prompt as the breach begins
    const breach = (byteAt: number | null) => {
      let s = huntBoard({ bytes: 0, grip: 3 });
      const mary = createCardInstance(s, MARY);
      mary.isRezzed = true;
      s.runner.rig.resources.push(mary);
      if (byteAt !== null) {
        s.corp.rd[byteAt] = { ...s.corp.rd[byteAt], cardCode: BYTE };
        s.corp.rdKnownToRunner = [{ id: s.corp.rd[byteAt].instanceId, code: BYTE, lo: byteAt, hi: byteAt }];
      }
      for (const c of s.corp.rd.slice(0, 2)) if (cardDef(c).type_code === 'agenda') Object.assign(c, { cardCode: NOT_TRAP });
      s = run(s, 'rd');
      s.activeRun!.extraAccesses = 1;
      for (let i = 0; i < 20 && !(activePrompt(s) as { source?: { cardCode?: string } } | undefined)?.source?.cardCode; i++) s = cont(s);
      expect((activePrompt(s) as { source?: { cardCode?: string } }).source?.cardCode).toBe(MARY);
      return s;
    };
    expect(answerOf(MARY, 'extra', breach(2))).toEqual({ kind: 'effect_choice', optionId: 'no' }); // the third card is Byte!
    expect(answerOf(MARY, 'extra', breach(null))).toEqual({ kind: 'effect_choice', optionId: 'yes' });
  });

  it('Mercury (R-420): free extra access of the breached central, a known Byte! at the next R&D position declined', () => {
    // Mercury as the Runner's identity, R&D breached with nothing broken: its prompt as the breach begins (7.3.5b)
    const breach = (server: 'rd' | 'hq', byteAt: number | null) => {
      let s = huntBoard({ bytes: 0, grip: 3 });
      setIdentity(s, 'runner', MERCURY);
      if (byteAt !== null) {
        s.corp.rd[byteAt] = { ...s.corp.rd[byteAt], cardCode: BYTE };
        s.corp.rdKnownToRunner = [{ id: s.corp.rd[byteAt].instanceId, code: BYTE, lo: byteAt, hi: byteAt }];
      }
      for (const c of s.corp.rd.slice(0, 2)) if (cardDef(c).type_code === 'agenda') Object.assign(c, { cardCode: NOT_TRAP });
      s = run(s, server);
      for (let i = 0; i < 20 && !(activePrompt(s) as { source?: { cardCode?: string } } | undefined)?.source?.cardCode; i++) s = cont(s);
      expect((activePrompt(s) as { source?: { cardCode?: string } }).source?.cardCode).toBe(MERCURY);
      return s;
    };
    expect(answerOf(MERCURY, 'access', breach('rd', 1))).toEqual({ kind: 'effect_choice', optionId: 'no' }); // the second card is Byte!
    expect(answerOf(MERCURY, 'access', breach('rd', null))).toEqual({ kind: 'effect_choice', optionId: 'yes' });
    expect(answerOf(MERCURY, 'access', breach('hq', null))).toEqual({ kind: 'effect_choice', optionId: 'yes' });
    // The deciding Runner (its own view, the prompt chain) takes the free card: it declined it on 29 of 302 prompts before
    const yes = breach('rd', null);
    expect((createAgent('runner', 'normal').chooseAction(yes) as { choice?: { optionId?: string } }).choice?.optionId).toBe('yes');
  });

  it("Rotary takes no tag for an R&D access at the hunt's board, and takes it with no trap unseen", () => {
    const inRun = (s: GameState) => run(s, 'rd');
    expect(answerOf(ROTARY, 'breach', inRun(huntBoard()))).toEqual({ kind: 'effect_choice', optionId: 'no' });
    const t = huntBoard({ bytes: 0 });
    t.runner.credits = 20; // a tag cheap to clear
    expect(answerOf(ROTARY, 'breach', inRun(t))).toEqual({ kind: 'effect_choice', optionId: 'tag' });
  });

  it('Rotary on an HQ of one card with a limit of 1 takes no tag: the extra access buys nothing', () => {
    const s = huntBoard({ bytes: 0 });
    s.runner.credits = 20;
    s.corp.hq.splice(1);
    if (cardDef(s.corp.hq[0]).type_code !== 'agenda') s.corp.hq[0] = { ...s.corp.hq[0], cardCode: s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!.cardCode };
    const r = run(s, 'hq');
    expect(asSide('runner', () => extraAccessWorth(r, 'hq'))).toBe(0);
    expect(answerOf(ROTARY, 'breach', r)).toEqual({ kind: 'effect_choice', optionId: 'no' });
  });

  it('the trap share divides by the agenda odds pool', () => {
    expect(agendaOdds(huntBoard()).unseen).toBeGreaterThan(0);
  });
});
