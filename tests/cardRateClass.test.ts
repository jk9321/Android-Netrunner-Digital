import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * R-14h (brief runner-rework/briefs/r14h-last-credits-fix.md rev 2, second pass C): every read of the deck's average card
 * declares when the card is played, and the class is the one ruled at step 0.1 (runner-rework/r14h-fix/step0-1-classes.md):
 * 'later' for a card that arrives on a later turn (next turn's money), 'now' for a card in the hand on the board priced or
 * lost from it now (today's credits). A call given the wrong class fails here, before any game shows it. A new call (or a
 * call moved within its file) needs its row here, in file order.
 */
const RULED: Record<string, [when: 'now' | 'later', reader: string][]> = {
  'cardPlans.ts': [
    ['now', "Measured Response in HQ, its damage counted by the damage clock: a held card's floor (as playedWorth, #17)"],
    ['now', 'Sell Out: 2 cards with the play (#24)'],
    ['now', 'principiaFuel: Knickknack fuel (#23)'],
  ],
  'cardProfiles.ts': [['later', 'unrezzedWorth: a Corp payout card still to rez, its draws (#33)']],
  'cards/elevation.ts': [
    ['later', 'Side Hustle credit counter: the card at 6 (#5)'],
    ['later', 'AU Co. power counters (#34)'],
    // #35, Embedded Reporting's next draw: 0 until the board prices a known top card of R&D (tracker F211, Dividends brief rev 1)
    ['later', 'Off the Books (#36)'],
    ['later', 'Next Big Thing (#37)'],
    ['now', 'Cacophony: cards the Corp loses (#30)'],
    ['later', 'Gourmand: a card on a later access (#6)'],
    // #22, Knickknack's trash pick (its entry's prompt answer): deleted by untangle U1c commit 2 (a run-price hook the walk
    // path skipped; no reader after commit 1, untangle/u1c/hook-probe.md)
    ['later', 'Knickknack: spent installs (#2)'],
    ['later', 'Knickknack: the Principia loop (#3)'],
    ['later', 'Side Hustle: a card once it holds 6 (#4)'],
  ],
  'cards/liberation.ts': [
    ['later', 'Solidarity Badge power counter, tagged (#7)'],
    ['later', 'Solidarity Badge power counter (#7)'],
    ['later', 'Lago Paranoá Shelter (#8)'],
    ['now', 'Joy Ride: cards at the run’s end (#25)'],
    ['later', 'LilyPAD (#9)'],
    ['now', 'Daniela Jorge Inácio: 2 cards from the grip (#29)'],
    ['later', 'Epiphany Analytica power counter (#38)'],
    ['later', 'Amanuensis power counter (#10)'],
    ['later', 'The Basalt Spire agenda counter (#39)'],
  ],
  // Parhelion (rough new-set values, 2026-12-02), classed by the step 0.1 rule: a card in hand or lost by the run or play
  // now is 'now' (as Joy Ride, Cacophony, Daniela), a card drawn on a later turn 'later'
  'cards/downfall.ts': [
    ['later', 'The Nihilist: 2 cards as a later turn begins'],
    ['later', 'The Nihilist virus counter: half of 2 cards drawn on a later turn'],
    ['later', 'Masterwork: a card on a later hardware install'],
    ['later', 'The Class Act: 4 cards at the end of the turn'],
    ['later', 'The Class Act: a better first draw on later turns'],
  ],
  'cards/midnightSun.ts': [
    ['now', 'Light the Fire!: a card the Corp loses at the run’s end'],
    ['now', 'Into the Depths: a card at the run’s end'],
    ['later', 'Stoneship Chart Room: 2 cards on a later turn'],
    ['now', 'Moon Pool: a card from Archives'],
  ],
  'cards/uprising.ts': [
    ['now', 'Gachapon: a card installed from the top 6'],
    ['later', 'Prognostic Q-Loop: a card seen on a later turn'],
    ['later', 'The Back power counter: heap cards back on later turns'],
    ['later', 'Aniccam: a card on a later turn'],
    ['now', 'Self-modifying Code: a program found now'],
    ['later', 'Buffer Drive: a card kept for a later turn'],
    ['later', 'DreamNet: a card on a later run'],
    ['later', 'Flower Sermon agenda counter: a card sculpted on a later turn'],
  ],
  'cards/parhelion.ts': [
    ['now', 'Katorga Breakout: a heap card to the grip at the run’s end'],
    ['now', 'Raindrops Cut Stone power counter: a card at the run’s end'],
    ['now', 'Nga power counter: a card the Corp loses'],
    ['later', 'Zenit Chip JZ-2MJ: a card on a later run'],
    ['later', 'Asmund Pudlat: hosted cards to the grip on later turns'],
    ['later', 'Dr. Nuka Vrolyck power counter: 3 cards for a click'],
    ['now', 'Vera Ivanovna Shuyskaya: a grip card trashed'],
  ],
  'cards/systemGateway.ts': [
    ['now', 'Carnivore: 2 cards from the grip (#26)'],
    ['now', 'T400 Memory Diamond: a hand slot (#27)'],
    ['later', 'Verbal Plasticity (#1)'],
    ['later', 'Spin Doctor spent, by the odds (#40)'],
    ['later', 'Spin Doctor spent, a known card, read by both sides (#41; #42, the Runner’s faceup read, folded in)'],
  ],
  'cards/vantagePoint.ts': [
    ['now', 'Hackerspace: hand size (#28)'],
    ['later', 'Nurse Hạnh (#11)'],
    ['later', 'Underdome Irregulars (#12)'],
    ['later', 'Read-Write Share (#13)'],
    ['later', 'Word on the Street (#14)'],
  ],
  'damageClock.ts': [
    ['now', "damageAfterClock: the cards an open card's hit takes, beside the damage clock (R-409; damageWorth's card part)"],
    ['now', "damageCardsAfterClock: a hosted damage counter's card (R-409; damageWorth's card part)"],
    ['now', 'damageWorth: a card lost to damage (#20)'],
    ['now', 'coreSlotWorth: a hand slot lost (#21)'],
  ],
  'effectValues.ts': [
    ['now', 'sabotageWorth: cards the Corp loses to sabotage (Time Bomb, Chastushka)'],
    ['now', "corpEffect's ctx.card (#31; R-14p splits it)"],
  ],
  // L-02 item 35: #15 (addRigCard) and #16 (playedWorth's rig payout) are one call in the owner, still 'later'
  'cardValues.ts': [['later', "runnerCardValue: a profiled Runner card's payout draws, installed or in the grip (#15, #16)"]],
  'evaluate.ts': [
    ['later', "corpCardWorth: a rezzed Corp payout card's draws (#32)"],
  ],
  // R-414: a tag punisher's draws land in HQ on the Corp's turn (corpDrawPrice's class)
  'tagUse.ts': [['now', "tagEffectWorth: the cards a tag punisher's use gives the Corp"]],
  'handValues.ts': [
    ['now', "playedWorth: an event's or operation's floor, a held card (#17)"],
    ['now', "ownHandValue: an unseen card in hand, cardRate (#18)"],
    ['now', "ownHandValue: an unseen card in hand, the other side's deck (#18)"],
    ['now', "clickWorth: the repeatable draw, cardRate (#19)"],
    ['now', "clickWorth: the repeatable draw, the other side's deck (#19)"],
  ],
  // R-D 3b B2 (tracker R-203): Jailbreak's draw on a successful run, a card in the grip mid-turn
  // R-D 2e (R-38, R-160): Anoetic Void's 2 HQ cards a stopper's use costs the Corp, cards in its hand now
  'runner/walkView.ts': [['now', "gatherRun: an HQ card Anoetic Void's use trashes"]],
  'runner/walkWorth.ts': [['now', "successRiders: a run card's success draws (Jailbreak)"]],
  // R-D 2g (tracker R-225): the card the Corp draws in place of an accessed R&D card the Runner trashes, on a later turn
  'promptCards.ts': [['now', 'sabotagePick: a card off the top of R&D the Corp trashes instead of an HQ card']],
  // R-390 S12: a draw subroutine's card is in HQ now (Jailbreak's success draws' class)
  'subroutineCosts.ts': [['now', 'corpDrawPrice: the cards a draw subroutine gives the Corp']],
  'accessPrices.ts': [['later', "trashedWorth: an accessed R&D card's trash, the next card drawn in its place"]],
  // A card an effect draws for the Runner now (rules 5.7.2a): in the grip this turn, kept to the hand limit
  'effectDraw.ts': [['now', 'effectDrawWorth: a card an effect draws for the Runner now']],
};

const AI = join(import.meta.dirname, '..', 'src', 'ai');
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []));

describe('the class of every read of the deck average card (R-14h step 0.1)', () => {
  it('every cardRate call, and every direct drawWorth call, has its ruled class, in file order', () => {
    const found: Record<string, string[]> = {};
    for (const path of files(AI)) {
      const name = relative(AI, path).replace(/\\/g, '/');
      const text = readFileSync(path, 'utf8');
      // a call's literal when: cardRate(state, side, 'now') or drawWorth(state, side, 'later'), not the definitions
      const calls = [...text.matchAll(/\b(cardRate|drawWorth)\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].filter(m => !/:\s*(GameState|DrawWhen)/.test(m[2]));
      if (!calls.length) continue;
      found[name] = calls.map(m => {
        const when = m[2].match(/,\s*'(now|later)'\s*$/);
        return when ? when[1] : `no literal when: ${m[0]}`;
      });
    }
    // valueModel.ts holds the definition and the deck card hook only; handValues' registration passes `when` through
    delete found['valueModel.ts'];
    const hook = found['handValues.ts']?.findIndex(w => w.includes('drawWorth(state, side, when)'));
    if (hook !== undefined && hook >= 0) found['handValues.ts'].splice(hook, 1);
    const want = Object.fromEntries(Object.entries(RULED).map(([f, rows]) => [f, rows.map(r => r[0])]));
    expect(found).toEqual(want);
  });
});
