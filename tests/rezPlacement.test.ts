import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports as it loads
import { type Plan, asSide, plan, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { corpCardValue, evaluate } from '../src/ai/evaluate';
import { PACE, corpEffect, rootSlot, runShare } from '../src/ai/effectValues';
import { corpCandidates } from '../src/ai/corp/candidates';
import { rezAllowed } from '../src/ai/rezTiming';
import { installDiagnostics } from '../src/ai/diagnostics';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

/**
 * Support build 2 (rez and placement wiring; brief netrunner-ai/support-builds/build2/brief.md): what stays after five
 * of the Corp's build 2 parts were deleted (cleanup 2026-12-15; the frozen Runner keeps its reads, R-316; upgradeWorth
 * and rootReads stay switches). Board
 * b2-hsr-303-t15-hr: std-high-speed-rail-3 v std-girl-wants-her-third seed 303, turn 15, 3 clicks, 2 credits: Humanoid
 * Resources (inst-29) unrezzed in remote-6.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
const rootCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;
/** A card in HQ is an asset (an install's card). */
const assetInHq = (s: GameState, id?: string) => cardDef(s.corp.hq.find(c => c.instanceId === id)!).type_code === 'asset';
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

/** The Runner's frame (the frozen Runner's reads, R-316); Corp frames price an installed asset at the bare input. */
const inRunner = <T>(f: () => T): T => asSide('runner', f);

describe('A: the Runner prices an installed asset by whether ice protects its server (assetRisk, rule 4.6.2: its server is public)', () => {
  for (const code of [NICO, REFUGE]) {
    it(`${cardDef({ cardCode: code } as CardInstance).title}: worth more behind ice than bare`, () => {
      const bare = assetBoard(code, false);
      const iced = assetBoard(code, true);
      expect(inRunner(() => corpCardValue(iced.card, iced.s))).toBeGreaterThan(inRunner(() => corpCardValue(bare.card, bare.s)));
    });
  }

  it('a formula that does not read the risk is unchanged (Charlotte Caçador: a board-blind formula, left for the value net)', () => {
    const bare = assetBoard(CHARLOTTE, false);
    const iced = assetBoard(CHARLOTTE, true);
    // Only other board inputs the ice moves (the Corp's card rate) change it, by a few hundredths
    expect(Math.abs(inRunner(() => corpCardValue(iced.card, iced.s)) - inRunner(() => corpCardValue(bare.card, bare.s)))).toBeLessThan(0.1);
  });

  it('a Corp frame asks the formula at the bare input on an iced server; the Runner\'s frame at the iced one', () => {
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
      const corp = icedReads(code, () => asSide('corp', () => corpCardValue(card, structuredClone(s))));
      expect(corp.length).toBeGreaterThan(0);
      expect(corp.every(x => x !== true)).toBe(true);
      expect(icedReads(code, () => inRunner(() => corpCardValue(card, structuredClone(s), 'runner', true)))).toContain(true);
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
    // pool's odds less the use). remote-1 holds nothing else: no run to stop, 0. 3.39 since the Corp's run gate reads the
    // Runner's own breach worth (remote-5's advanced card behind an unknown Tithe reads a 0.04 steal, not 0.43)
    expect(inCorp(s, () => corpCardValue(inRd, s))).toBeCloseTo(3.39, 1);
    expect(inCorp(s, () => corpCardValue(alone, s))).toBe(0);
    // With an agenda beside it in its remote, the runs there are worth stopping
    const t = structuredClone(s);
    installCorpForTest(t, '30067', 'remote-1');
    expect(inCorp(t, () => corpCardValue(t.corp.servers['remote-1'].root[0], t))).toBeGreaterThan(0);
  });
  it('upgradeWorth off: an upgrade is priced at its keep wherever it sits', () => {
    const s = newGame();
    const onHq = installCorpForTest(s, MANEGARM, 'hq');
    expect(withPricing({ plan: { ...plan(), rezPlacement: { ...plan().rezPlacement, upgradeWorth: false } } }, () => corpCardValue(rootCard(s, onHq), s))).toBeCloseTo(corpEffect(s, MANEGARM)!.keep);
  });
});

describe('the Runner\'s board view of an upgrade', () => {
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

describe('R: a click-only asset is rezzed when its use is legal after the rez', () => {
  const HR = 'inst-29';
  // Since the corp gameplan fold every legal server of an install is offered (brief rev 6, B0/B4), so asset installs on a
  // new remote (the second Humanoid Resources' counted destination was remote-7) are offered too and their play values
  // rank them just above the rez; the rez is next, open, before every other play
  it('HSR T15: Humanoid Resources\' rez is offered open with 3 clicks, behind asset installs on a new remote', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const order = inCorp(s, () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }));
    const at = order.findIndex(c => c.action.type === 'REZ_CARD' && c.card === HR);
    expect(order[at]).toMatchObject({ line: 4, behind: false, card: HR });
    expect(order.slice(0, at).every(c => c.action.type === 'INSTALL_CARD' && c.action.asNewRemote && assetInHq(s, c.card))).toBe(true);
    // Top-Down Solutions' play installs the Send a Message it draws into remote-6, whose steal on the Runner's next turn
    // the board now prices (evaluate.ts remoteAgendasExposure, 2.0): it reads below a credit click and files behind
    const topDown = order.find(c => c.action.type === 'PLAY_OPERATION_OR_EVENT' && cardDef(s.corp.hq.find(h => h.instanceId === c.card)!).title === 'Top-Down Solutions');
    expect(topDown).toMatchObject({ line: 4, behind: true });
  });

  it('rezAllowed: with the 3 clicks its use takes, not with 2 (rule 5.6.2a: rezzed in the window before the action that uses it)', () => {
    const s = read('b2-hsr-303-t15-hr.json');
    const hr = rootCard(s, HR);
    expect(inCorp(s, () => rezAllowed(s, hr, 0))).toBe(true);
    const two: GameState = { ...structuredClone(s), corp: { ...structuredClone(s.corp), clicks: 2 } };
    expect(inCorp(two, () => rezAllowed(two, rootCard(two, HR), 0))).toBe(false);
  });
});

describe('card facts the upgrade worth reads (CardAI movesItself)', () => {
  // The facts live on the card entries; the text here only checks that no upgrade in the card pool was missed
  it('marks every upgrade that moves itself, and only those', async () => {
    const { ALL_CARDS } = await import('../src/core/cards');
    const { movesItselfOf } = await import('../src/ai/cards');
    const upgrades = ALL_CARDS.filter(c => c.type_code === 'upgrade');
    const byText = upgrades.filter(c => /move this upgrade to the root of|this upgrade moves to the root/i.test(c.stripped_text ?? '')).map(c => c.stripped_title).sort();
    expect(upgrades.filter(c => movesItselfOf(c.code)).map(c => c.stripped_title).sort()).toEqual(byText);
    expect(byText).toEqual(['Adrian Seis', 'Isaac Liberdade', 'Mercia B4LL4RD', 'The Holo Man', 'Vovo Ozetti'].sort());
  });

  it('lists the marked cards our deck pools hold', async () => {
    const { STANDARD_POOL_DECKS } = await import('../src/data/testDecks/standardPool');
    const { ALL_DECKS } = await import('../scripts/nsg-sample-decks');
    const { ALL_CARDS } = await import('../src/core/cards');
    const { movesItselfOf } = await import('../src/ai/cards');
    const titles = new Set([...STANDARD_POOL_DECKS, ...ALL_DECKS].flatMap(d => Object.keys(d.cards)));
    const inPools = (f: (code: string) => boolean) => ALL_CARDS.filter(c => f(c.code) && (titles.has(c.title) || titles.has(c.stripped_title ?? c.title))).map(c => c.stripped_title).sort();
    expect({ movesItself: inPools(movesItselfOf) }).toMatchInlineSnapshot(`
      {
        "movesItself": [
          "Mercia B4LL4RD",
          "The Holo Man",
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

