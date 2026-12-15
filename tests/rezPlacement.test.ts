import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports as it loads
import { type Plan, asSide, plan, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { corpCardValue, evaluate } from '../src/ai/evaluate';
import { PACE, corpEffect, rootSlot, runShare } from '../src/ai/effectValues';
import { assetCover, assetPartner } from '../src/ai/corp/placement';
import { corpCandidates } from '../src/ai/corp/candidates';
import { rezAllowed, rezzedUse } from '../src/ai/corp/rez';
import { playoutLine } from '../src/ai/corp/core';
import { simulate } from '../src/ai/prompts';
import { installDiagnostics } from '../src/ai/diagnostics';
import { giveCard, installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * Support build 2 (rez and placement wiring; brief netrunner-ai/support-builds/build2/brief.md). Boards from AI v AI
 * games on beta 8ee9c66 (scripts/b2/watch.ts, the state before the move):
 *  - b2-flower-606-t5-agenda: std-flower-in-a-hurricane v std-pop-sound seed 606, Corp turn 5, 3 clicks: La Costa Grid
 *    alone in remote-1, Manegarm Skunkworks (rezzed) alone in remote-2, Malapert Data Vault alone in remote-3, Fujii
 *    Asset Retrieval in HQ. Beta installed the agenda in a new remote.
 *  - b2-flower-606-t8-lacosta: the same game, turn 8: a second La Costa Grid (inst-3) in HQ. Beta put it in a new remote.
 *  - b2-ob-202-t1-hr: std-efficiency-ob v std-bling-seb-is-new seed 202, Corp turn 1, 2 clicks (loop 2 branch, coverWorth
 *    off): Humanoid Resources (inst-37) and ice (inst-26) in HQ, no remote. The game installed HR in a new bare remote.
 *  - b2-hsr-303-t15-hr: std-high-speed-rail-3 v std-girl-wants-her-third seed 303, turn 15, 3 clicks, 2 credits:
 *    Humanoid Resources (inst-29) unrezzed in remote-6. Beta rezzes and uses it that turn.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
const rootCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
const NICO = '30037';
const REFUGE = '33033';
const CHARLOTTE = '34107';
const MANEGARM = '30042';
const ICE = '33043'; // Anemone: any ice; only its presence in front of the server is read

/** The same asset in remote-9, with or without an ice in front. */
function assetBoard(code: string, iced: boolean): { s: GameState; card: CardInstance } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-9');
  if (iced) installIceForTest(s, ICE, 'remote-9', false);
  return { s, card: rootCard(s, id) };
}

describe('A: an installed asset is priced by whether ice protects its server (assetRisk, rule 4.6.2: its server is public)', () => {
  for (const code of [NICO, REFUGE]) {
    it(`${cardDef({ cardCode: code } as CardInstance).title}: worth more behind ice than bare`, () => {
      const bare = assetBoard(code, false);
      const iced = assetBoard(code, true);
      expect(corpCardValue(iced.card, iced.s)).toBeGreaterThan(corpCardValue(bare.card, bare.s));
    });
  }

  it('a formula that does not read the risk is unchanged (Charlotte Caçador: a board-blind formula, left for the value net)', () => {
    const bare = assetBoard(CHARLOTTE, false);
    const iced = assetBoard(CHARLOTTE, true);
    // Only other board inputs the ice moves (the Corp's card rate) change it, by a few hundredths
    expect(Math.abs(corpCardValue(iced.card, iced.s) - corpCardValue(bare.card, bare.s))).toBeLessThan(0.1);
  });

  it('runnerPlace off (R-316\'s switch): the Runner\'s reads (its view and trash-or-leave, left) are as before build 2: on an iced server the formula is asked at the bare input', () => {
    const runnerOff = <T>(f: () => T): T => withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, runnerPlace: false } } }, f);
    /** The `iced` input each formula or profile read of `code` got while `price` ran (corpEffect's and unrezzedWorth's logs). */
    const icedReads = (code: string, price: () => number): unknown[] => {
      const seen: unknown[] = [];
      const diag = installDiagnostics();
      diag.onValue = (_q, site, _s, _v, args) => {
        if (site === 'corpEffect' && args[0] === code) seen.push(args[2]);
        if (site === 'unrezzedWorth' && args[0] === code) seen.push(args[1]);
      };
      try {
        price();
      } finally {
        diag.onValue = undefined;
      }
      return seen;
    };
    for (const code of [NICO, REFUGE]) {
      const { s, card } = assetBoard(code, true);
      const left = icedReads(code, () => runnerOff(() => corpCardValue(card, structuredClone(s), 'runner', true)));
      expect(left.length).toBeGreaterThan(0);
      expect(left.every(x => x === false)).toBe(true);
      expect(icedReads(code, () => runnerOff(() => corpCardValue(card, structuredClone(s), 'runner'))).every(x => x === false)).toBe(true);
      expect(icedReads(code, () => corpCardValue(card, structuredClone(s)))).toContain(true);
    }
  });

  it('a card not installed keeps the bare price (corpEffect without iced)', () => {
    const s = newGame();
    expect(corpEffect(s, REFUGE)!.keep).toBeCloseTo(corpEffect(s, REFUGE, false, false)!.keep);
    expect(corpEffect(s, REFUGE, false, true)!.keep).toBeGreaterThan(corpEffect(s, REFUGE)!.keep);
  });
});

describe('U3: an installed upgrade is priced by its server (CorpEffect.upgrade: [scoring remote, HQ or R&D])', () => {
  it('Manegarm Skunkworks is priced on the runs its own server draws (runShare): HQ, R&D, Archives, a remote', () => {
    const s = newGame();
    const AGENDA = '30067'; // any agenda: a remote with something to run for
    const at = { hq: installCorpForTest(s, MANEGARM, 'hq'), rd: installCorpForTest(s, MANEGARM, 'rd'), archives: installCorpForTest(s, MANEGARM, 'archives'), alone: installCorpForTest(s, MANEGARM, 'remote-8'), withAgenda: installCorpForTest(s, MANEGARM, 'remote-9') };
    installCorpForTest(s, AGENDA, 'remote-9');
    const worth = Object.fromEntries(Object.entries(at).map(([k, id]) => [k, corpCardValue(rootCard(s, id), s)])) as Record<keyof typeof at, number>;
    // Each is its formula at that server's share: HQ 0.37, R&D 0.17, an empty Archives 0, a remote alone 0, the one
    // remote with a root card the whole remotes' share 0.41 (the alone remote holds only Manegarm itself)
    // plan.tollStops: the toll also reads the access there (effectValues.ts tollWorth), so each slot's own access
    const slotOf = (id: string) => rootSlot(s, rootCard(s, id))!;
    const priced = (share: number, id: string) => corpEffect(s, MANEGARM, false, false, { ...slotOf(id), share, access: slotOf(id).access })!.keep;
    expect(worth.hq).toBeCloseTo(priced(PACE.hqShare, at.hq));
    expect(worth.rd).toBeCloseTo(priced(PACE.rdShare, at.rd));
    expect(worth.archives).toBeCloseTo(priced(0, at.archives));
    expect(worth.alone).toBeCloseTo(priced(0, at.alone));
    expect(worth.withAgenda).toBeCloseTo(priced(PACE.remoteShare / 2, at.withAgenda));
    expect(worth.hq).toBeGreaterThan(worth.rd);
    expect(worth.rd).toBeGreaterThan(worth.archives);
    expect(runShare(s, 'remote-9')).toBeCloseTo(PACE.remoteShare / 2);
    expect(runShare(s, 'remote-8', at.alone)).toBe(0);
    // Off: today's flat price, one number wherever it sits
    withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, upgradeWorth: false } } as Plan }, () => {
      const flat = Object.values(at).map(id => corpCardValue(rootCard(s, id), s));
      for (const v of flat) expect(v).toBeCloseTo(flat[0]);
    });
  });

  it('Anoetic Void is priced on the runs its server draws at an access there, not two accesses anywhere (bug report #4 board)', () => {
    const s = read('bug-report-4-turn13.json');
    const [inRd, alone] = [s.corp.servers.rd.root[0], s.corp.servers['remote-1'].root[0]];
    expect([cardDef(inRd).title, cardDef(alone).title]).toEqual(['Anoetic Void', 'Anoetic Void']);
    // R&D: 1.33 runs x 0.17 x (an R&D access, as the Corp knows R&D, less the use) a turn; was 12.34 (2 accesses at the
    // pool's odds less the use). remote-1 holds nothing else: no run to stop, 0. 3.91 (was 3.82) since the damage clock
    // reads the Corp's hand chance
    expect(inCorp(s, () => corpCardValue(inRd, s))).toBeCloseTo(3.91, 1);
    expect(inCorp(s, () => corpCardValue(alone, s))).toBe(0);
    // With an agenda beside it in its remote, the runs there are worth stopping
    const t = structuredClone(s);
    installCorpForTest(t, '30067', 'remote-1');
    expect(inCorp(t, () => corpCardValue(t.corp.servers['remote-1'].root[0], t))).toBeGreaterThan(0);
  });

  it('the Runner\'s board view never prices a facedown upgrade by its code: corpCardValue is not asked for it (R-D)', () => {
    const s = newGame();
    const id = installCorpForTest(s, MANEGARM, 'remote-9');
    const asked: unknown[] = [];
    const diag = installDiagnostics();
    diag.onValue = (_q, site, _s, _v, args) => { if (site.startsWith('corpCardValue')) asked.push((args[0] as CardInstance | undefined)?.instanceId); };
    try {
      evaluate(s, 'runner');
    } finally {
      diag.onValue = undefined;
    }
    expect(asked).not.toContain(id);
  });
});

describe('U1: an upgrade goes where the agendas go, not into a server of its own (rules 3.6.2, 3.6.5)', () => {
  const lacosta = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-3', asNewRemote: true } as GameAction;
  it('Flower T8: no remote holds an agenda or ice it may join, so the second La Costa Grid keeps its new remote (bare upgrade-only remotes are not stacked: red team S2)', () => {
    const s = read('b2-flower-606-t8-lacosta.json');
    expect(inCorp(s, () => assetPartner(s, lacosta))).toBeNull();
  });

  it('Flower T8 with ice on remotes 1 and 2: it joins remote-2, never remote-1 (one region per server, 3.6.5), never remote-5 (an asset in its root)', () => {
    const s: GameState = structuredClone(read('b2-flower-606-t8-lacosta.json'));
    installIceForTest(s, ICE, 'remote-1', true);
    installIceForTest(s, ICE, 'remote-2', true);
    expect(inCorp(s, () => assetPartner(s, lacosta))).toMatchObject({ targetServerId: 'remote-2' });
  });

  it('an upgrade joins the scoring remote even while it is reserved for an agenda (the reservation keeps the root slot; an upgrade takes none)', () => {
    const s = newGame();
    installIceForTest(s, ICE, 'remote-9', true);
    installIceForTest(s, ICE, 'remote-9', true);
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-agenda', cardCode: '30068' });
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-up', cardCode: MANEGARM });
    const pick = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-up', asNewRemote: true } as GameAction;
    expect(inCorp(s, () => assetPartner(s, pick))).toMatchObject({ targetServerId: 'remote-9' });
  });

  /** Flower T5 with an ice in HQ: the agenda (inst-33) waits in HQ, 3 clicks, 6 credits. */
  const t5WithIce = (): { s: GameState; pick: GameAction } => {
    const s: GameState = structuredClone(read('b2-flower-606-t5-agenda.json'));
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-ice', cardCode: ICE });
    return { s, pick: { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-ice', asNewRemote: true } as GameAction };
  };

  it('U1b Flower T5: the ice of a paid build pair goes in front of an upgrades-only remote', () => {
    const { s, pick } = t5WithIce();
    expect(['remote-1', 'remote-2', 'remote-3']).toContain((inCorp(s, () => assetPartner(s, pick)) as { targetServerId?: string } | null)?.targetServerId);
  });

  it('U1b only for a build pair it can pay for (red team S2): not with one click, not with nothing in HQ to go behind it, not unpaid', () => {
    const oneClick = t5WithIce();
    oneClick.s.corp.clicks = 1;
    expect(inCorp(oneClick.s, () => assetPartner(oneClick.s, oneClick.pick))).toBeNull();
    const noRoot = t5WithIce();
    noRoot.s.corp.hq = noRoot.s.corp.hq.filter(c => c.instanceId !== 'inst-33');
    expect(inCorp(noRoot.s, () => assetPartner(noRoot.s, noRoot.pick))).toBeNull();
    const broke = t5WithIce();
    broke.s.corp.credits = 0;
    expect(inCorp(broke.s, () => assetPartner(broke.s, broke.pick))).toBeNull();
  });
});

describe('R: a click-only asset is rezzed when its use is legal after the rez, and the planner\'s line uses it next', () => {
  const HR = 'inst-29';
  it('HSR T15: Humanoid Resources\' rez is offered first, open, with 3 clicks', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const order = inCorp(s, () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }));
    expect(order[0]).toMatchObject({ line: 4, behind: false, card: HR });
    expect(order[0].action.type).toBe('REZ_CARD');
  });

  it('rezAllowed: with the 3 clicks its use takes, not with 2 (rule 5.6.2a: rezzed in the window before the action that uses it)', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const hr = rootCard(s, HR);
    expect(inCorp(s, () => rezAllowed(s, hr, 0))).toBe(true);
    const two: GameState = { ...structuredClone(s), corp: { ...structuredClone(s.corp), clicks: 2 } };
    expect(inCorp(two, () => rezAllowed(two, rootCard(two, HR), 0))).toBe(false);
  });

  it('the line that rezzes it plays its use as the next step, whatever the order would pick', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const rez = { type: 'REZ_CARD', player: 'corp', cardInstanceId: HR } as GameAction;
    const after = simulate(s, rez)!;
    const line = playoutLine(null, () => []);
    line.first(s, rez);
    const credit = { type: 'GAIN_CREDIT', player: 'corp' } as GameAction;
    expect(inCorp(after, () => line.step(after, credit))).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: HR });
    // Only right after the rez: a later step is the order's pick again
    expect(rezzedUse(s, HR)).toBeUndefined(); // not rezzed yet
  });
});

describe('one switch per part (plan.rezPlacement), each off is today\'s play', () => {
  const off = <T>(part: keyof Plan['rezPlacement'], f: () => T): T => withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, [part]: false } } }, f);
  it('assetRisk off: an asset behind ice is priced at the bare risk', () => {
    const iced = assetBoard(NICO, true);
    const bare = assetBoard(NICO, false);
    expect(off('assetRisk', () => corpCardValue(iced.card, iced.s))).toBeCloseTo(off('assetRisk', () => corpCardValue(bare.card, bare.s)), 1);
  });
  it('upgradeWorth off: an upgrade is priced at its keep wherever it sits', () => {
    const s = newGame();
    const onHq = installCorpForTest(s, MANEGARM, 'hq');
    expect(off('upgradeWorth', () => corpCardValue(rootCard(s, onHq), s))).toBeCloseTo(corpEffect(s, MANEGARM)!.keep);
  });
  it('upgradeJoins off: the upgrade keeps the pick\'s new remote (the scoring remote reserved for an agenda)', () => {
    const s = newGame();
    installIceForTest(s, ICE, 'remote-9', true);
    installIceForTest(s, ICE, 'remote-9', true);
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-agenda', cardCode: '30068' });
    s.corp.hq.push({ ...structuredClone(s.corp.hq[0]), instanceId: 'inst-up', cardCode: MANEGARM });
    const pick = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-up', asNewRemote: true } as GameAction;
    expect(off('upgradeJoins', () => inCorp(s, () => assetPartner(s, pick)))).toBeNull();
  });
  it('rezThenUse off: the line\'s step after the rez is the order\'s', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const rez = { type: 'REZ_CARD', player: 'corp', cardInstanceId: 'inst-29' } as GameAction;
    const after = simulate(s, rez)!;
    const credit = { type: 'GAIN_CREDIT', player: 'corp' } as GameAction;
    off('rezThenUse', () => {
      const line = playoutLine(null, () => []);
      line.first(s, rez);
      expect(inCorp(after, () => line.step(after, credit))?.type).not.toBe('USE_ABILITY');
    });
  });
});

describe('card facts the placement and upgrade worth read (CardAI movesItself, servesRootAsset)', () => {
  // The facts live on the card entries; the text here only checks that no upgrade in the card pool was missed
  it('marks every upgrade that moves itself, and only those', async () => {
    const { ALL_CARDS } = await import('../src/core/cards');
    const { movesItselfOf } = await import('../src/ai/cards');
    const upgrades = ALL_CARDS.filter(c => c.type_code === 'upgrade');
    const byText = upgrades.filter(c => /move this upgrade to the root of|this upgrade moves to the root/i.test(c.stripped_text ?? '')).map(c => c.stripped_title).sort();
    expect(upgrades.filter(c => movesItselfOf(c.code)).map(c => c.stripped_title).sort()).toEqual(byText);
    expect(byText).toEqual(['Adrian Seis', 'Isaac Liberdade', 'Mercia B4LL4RD', 'The Holo Man', 'Vovo Ozetti'].sort());
  });

  it('marks the upgrades that work on the asset in their root', async () => {
    const { ALL_CARDS } = await import('../src/core/cards');
    const { servesRootAssetOf } = await import('../src/ai/cards');
    const upgrades = ALL_CARDS.filter(c => c.type_code === 'upgrade');
    const byText = upgrades.filter(c => /assets? in the root of this server/i.test(c.stripped_text ?? '')).map(c => c.stripped_title).sort();
    expect(upgrades.filter(c => servesRootAssetOf(c.code)).map(c => c.stripped_title).sort()).toEqual(byText);
    expect(byText).toEqual(['Mahkota Langit Grid']);
  });

  it('lists the marked cards our deck pools hold', async () => {
    const { STANDARD_POOL_DECKS } = await import('../src/data/testDecks/standardPool');
    const { ALL_DECKS } = await import('../scripts/nsg-sample-decks');
    const { ALL_CARDS } = await import('../src/core/cards');
    const { movesItselfOf, servesRootAssetOf } = await import('../src/ai/cards');
    const titles = new Set([...STANDARD_POOL_DECKS, ...ALL_DECKS].flatMap(d => Object.keys(d.cards)));
    const inPools = (f: (code: string) => boolean) => ALL_CARDS.filter(c => f(c.code) && (titles.has(c.title) || titles.has(c.stripped_title ?? c.title))).map(c => c.stripped_title).sort();
    expect({ movesItself: inPools(movesItselfOf), servesRootAsset: inPools(servesRootAssetOf) }).toMatchInlineSnapshot(`
      {
        "movesItself": [
          "Mercia B4LL4RD",
          "The Holo Man",
        ],
        "servesRootAsset": [
          "Mahkota Langit Grid",
        ],
      }
    `);
  });
});

describe('La Costa Grid reads the card in its root (plan.rezPlacement.rootReads; rule 5.6.1: it places as the turn begins)', () => {
  const LA_COSTA = '26112';
  const AGENDA = '30067'; // Offworld Office: 4 to advance
  const off = <T>(f: () => T): T => withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, rootReads: false } } }, f);
  /** La Costa Grid unrezzed in remote-9 behind one ice, with or without an unadvanced agenda beside it; 10 credits. */
  function board(agenda: boolean, turnStart: boolean): { s: GameState; grid: CardInstance } {
    const s = newGame();
    const id = installCorpForTest(s, LA_COSTA, 'remote-9');
    installIceForTest(s, ICE, 'remote-9', false);
    if (agenda) installCorpForTest(s, AGENDA, 'remote-9');
    s.corp.credits = 10;
    if (turnStart) s.turnStep = { kind: 'corp_turn_start' } as GameState['turnStep'];
    return { s, grid: rootCard(s, id) };
  }

  it('is rezzed in the window before the turn begins when an agenda that needs counters sits in its root (beta: never, its flat 2.5 is below the rez of 3)', () => {
    const { s, grid } = board(true, true);
    expect(inCorp(s, () => rezAllowed(s, grid, 0))).toBe(true);
    expect(off(() => inCorp(s, () => rezAllowed(s, grid, 0)))).toBe(false);
  });

  it('is not rezzed with nothing in its root, nor in the action phase (it would sit rezzed a whole Runner turn before placing)', () => {
    const empty = board(false, true);
    expect(inCorp(empty.s, () => rezAllowed(empty.s, empty.grid, 0))).toBe(false);
    const main = board(true, false);
    expect(inCorp(main.s, () => rezAllowed(main.s, main.grid, 0))).toBe(false);
  });

  it('the Corp prices it with the agenda beside it at the counters to come, so the agenda goes where it is; the Runner view is unchanged', () => {
    const withAgenda = board(true, false);
    const alone = board(false, false);
    const worth = (b: { s: GameState; grid: CardInstance }, viewer: 'corp' | 'runner') => inCorp(b.s, () => corpCardValue(b.grid, b.s, viewer));
    expect(worth(withAgenda, 'corp')).toBeGreaterThan(worth(alone, 'corp') + 1);
    expect(worth(withAgenda, 'runner')).toBe(worth(alone, 'runner'));
    expect(off(() => worth(withAgenda, 'corp'))).toBe(off(() => worth(alone, 'corp')));
  });
});

describe('the asset line covers an asset worth more behind ice (plan.rezPlacement.coverWorth)', () => {
  const HR = '35039'; // Humanoid Resources: no money profile, a click ability
  const off = <T>(f: () => T): T => withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, coverWorth: false } } }, f);
  /** An empty HQ but for `code` and one ice; 3 clicks, 8 credits, no remote: nothing reserved for an agenda. */
  function board(code: string): { s: GameState; pick: GameAction } {
    const s = newGame();
    s.corp.hq = [];
    const id = giveCard(s, 'corp', code);
    giveCard(s, 'corp', ICE);
    s.corp.clicks = 3;
    s.corp.credits = 8;
    return { s, pick: { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, asNewRemote: true } as GameAction };
  }

  it('Humanoid Resources bound for a new bare remote begins the ice-first line (beta: only money assets did)', () => {
    const { s, pick } = board(HR);
    expect(inCorp(s, () => assetCover(s, pick))).toMatchObject({ kind: 'asset', server: 'new remote', form: 'install+ice' });
    expect(off(() => inCorp(s, () => assetCover(s, pick)))).toBeNull();
  });

  it('Efficiency Ob T1 (b2-ob-202-t1-hr): Humanoid Resources begins the line behind the ice in HQ; with the switch off no line, and the game put it in a bare remote', () => {
    const s = read('b2-ob-202-t1-hr.json');
    const pick = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: 'inst-37', asNewRemote: true } as GameAction;
    expect(inCorp(s, () => assetCover(s, pick))).toMatchObject({ agendaId: 'inst-37', form: 'install+ice', iceId: 'inst-26' });
    expect(off(() => inCorp(s, () => assetCover(s, pick)))).toBeNull();
  });

  it('a trap is not covered: it wants the run', () => {
    const { s, pick } = board('35050'); // Byte!
    expect(inCorp(s, () => assetCover(s, pick))).toBeNull();
  });
});
