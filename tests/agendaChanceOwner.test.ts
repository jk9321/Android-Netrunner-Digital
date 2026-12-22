/**
 * One owner of the Runner's agenda chance for a facedown remote root card (R-318; step 0 rev 1,
 * netrunner-ai/runner-rework/r-d/agenda-chance-owner/step0-rev1.md): hiddenPool.ts rootCounts gives two views of the
 * same pool counts. The BELIEF (rootAgendaBelief: where the Corp's agendas are) is read by zoneAgendas, boardNeed and
 * rootCardAccess; the CHECK (serverOdds.ts remoteAgendaOdds: the price of checking a card) by serverWorth and corpBoardValue's
 * Runner leaf. An advanced card's counters can come from an any-card placer (rule 1.18.2) only once the Runner has seen
 * one used, and that moves the belief, never the check (rule 1.18.3 keeps the check at the advanceable cards).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, createRng, nextFloat } from '../src/core';
import { BARE_REMOTE_AGENDA_SHARE, ICED_REMOTE_AGENDA_FACTOR, ICED_REMOTE_MIN_ICE, PLAYED_CARDS_WEIGHT, anyPlacerSeen, drawnAgendas, onePool, poolAgendas, rootAgendaBelief, rootAgendaChance, rootAgendaOdds, zoneAgendaOdds, zoneAgendas } from '../src/ai/hiddenPool';
import { accessWorth, agendaOdds } from '../src/ai/effectValues';
import { rootCardAccess } from '../src/ai/accessPrices';
import { bareLiveThreat, remoteAgendaOdds, rootTrapShare } from '../src/ai/serverOdds';
import { dealRunnerUnknowns, guessRunnerView } from '../src/ai/runnerReply';
import { newGame, startRunnerTurn } from './helpers';

const OFFWORLD = '30067', BYTE = '35050', REGOLITH = '30071', HEDGE_FUND = '30075', URTICA = '30045', DRAGO = '33051', SEAMLESS = '30040', PALISADE = '30072';

/** HQ and R&D rewritten to `codes` (the rest Hedge Fund), and Offworld Office facedown in each of `roots` remotes (advanced `adv`; `iced`: one rezzed Palisade in front, or `ice` of them). */
function board(codes: string[], roots: { adv: number; iced?: boolean; ice?: number }[]): GameState {
  const s = newGame(1);
  [...s.corp.hq, ...s.corp.rd].forEach((c, i) => void (c.cardCode = codes[i] ?? HEDGE_FUND));
  roots.forEach((r, k) => {
    const card = s.corp.rd.pop()!;
    card.cardCode = OFFWORLD;
    card.advancementCounters = r.adv;
    const ice: CardInstance[] = [];
    for (let n = 0; n < (r.ice ?? (r.iced ? 1 : 0)); n++) {
      const i = s.corp.rd.pop()!;
      i.cardCode = PALISADE;
      i.isRezzed = true;
      i.faceUp = true;
      ice.push(i);
    }
    s.corp.servers[`remote-${k + 1}`] = { id: `remote-${k + 1}`, name: `Server ${k + 1}`, isRemote: true, ice, root: [card] };
  });
  startRunnerTurn(s);
  return s;
}
const root = (s: GameState, k = 1) => s.corp.servers[`remote-${k}`].root[0];
/** A Hedge Fund from R&D played: Seamless Launch faceup in Archives (an any-card placer used, public). */
const seamlessUsed = (s: GameState) => {
  const c = s.corp.rd.find(x => x.cardCode === HEDGE_FUND)!;
  s.corp.rd.splice(s.corp.rd.indexOf(c), 1);
  c.cardCode = SEAMLESS;
  c.faceUp = true;
  s.corp.archives.faceUp.push(c);
};
const POOL = [OFFWORLD, OFFWORLD, BYTE, BYTE, REGOLITH, URTICA, DRAGO];

describe('an advanced card: the belief reads seen any-card placers (1.18.2), the check never does (1.18.3)', () => {
  it('no placer seen: belief and check are the agendas over the advanceable cards', () => {
    const s = board(POOL, [{ adv: 2 }]);
    expect(anyPlacerSeen(s)).toBe(false);
    // 3 Offworld Office (one the root card) against Urtica Cipher and Drago Ivanov: Byte! and Regolith cannot be advanced
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s))).toBe(3 / 5);
    expect(rootAgendaBelief(s, onePool(s, 'runner'), root(s))).toBe(3 / 5);
  });

  it('Seamless Launch faceup in Archives: the belief is the agendas over every root kind, the check unchanged', () => {
    const s = board(POOL, [{ adv: 2 }]);
    seamlessUsed(s);
    expect(anyPlacerSeen(s)).toBe(true);
    // 3 agendas, 4 assets (Byte! x2, Regolith, Urtica), 1 upgrade (Drago)
    expect(rootAgendaBelief(s, onePool(s, 'runner'), root(s))).toBe(3 / 8);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s))).toBe(3 / 5);
  });

  it('a placer still unseen (in HQ) has placed nothing: the belief stays at the advanceable cards', () => {
    const s = board([...POOL, SEAMLESS], [{ adv: 2 }]);
    expect(anyPlacerSeen(s)).toBe(false);
    expect(rootAgendaBelief(s, onePool(s, 'runner'), root(s))).toBe(3 / 5);
  });
});

describe('unadvanced roots read the pool less the advanced roots\' expected cards (S4)', () => {
  it('the roots never hold more agendas than the pool: small pool, mixed roots and facedown Archives', () => {
    // 2 agendas in HQ and R&D plus the roots' own Offworld Offices
    const s = board([OFFWORLD, OFFWORLD, URTICA, DRAGO, REGOLITH], [{ adv: 2 }, { adv: 3 }, { adv: 0 }, { adv: 0, iced: true }]);
    s.corp.archives.faceDown.push(s.corp.hq.pop()!);
    const z = zoneAgendas(s);
    const hidden = poolAgendas(onePool(s, 'runner')).length;
    expect(z.hq + z.rd + z.roots + z.archives).toBeLessThanOrEqual(hidden + 1e-9);
  });

  it('an advanced root lowers an unadvanced root\'s share by its expected agenda', () => {
    const one = board(POOL, [{ adv: 0, iced: true }]);
    const two = board(POOL, [{ adv: 0, iced: true }, { adv: 2 }]);
    // The second board has one more Offworld Office in the pool (the advanced root), so compare against the unconditioned count
    const p = onePool(two, 'runner');
    const agendas = poolAgendas(p).length;
    expect(rootAgendaOdds(two, p, root(two))).toBeLessThan(rootAgendaOdds(one, onePool(one, 'runner'), root(one)) * (agendas / (agendas - 1)));
  });
});

describe('a bare card the Corp could score from: the check keeps the pool share, the belief the measured bare share', () => {
  it('belief = 0.09 x the pool share; the check (and serverWorth, corpBoardValue\'s leaf) the pool share', () => {
    // Seamless Launch in the pool: a click and its 2 counters plus 2 advances reach Offworld Office's 4
    const s = board([...POOL, SEAMLESS], [{ adv: 0 }]);
    s.corp.credits = 10;
    const p = onePool(s, 'runner');
    expect(bareLiveThreat(s, p)).toBe(true);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s))).toBe(rootAgendaOdds(s, p, root(s)));
    expect(rootAgendaBelief(s, p, root(s))).toBeCloseTo(rootAgendaOdds(s, p, root(s)) * BARE_REMOTE_AGENDA_SHARE, 12);
  });

  it('rootCardAccess (an access where an agenda is neither stolen nor trashed) reads the belief', () => {
    // A pool with no trap: the access is worth 1 less the agenda chance, the belief's
    const s = board([OFFWORLD, OFFWORLD, REGOLITH, DRAGO, REGOLITH], [{ adv: 0 }, { adv: 0, iced: true }]);
    const p = onePool(s, 'runner');
    expect(rootCardAccess(s, 'remote-1', root(s, 1), 'remote-1')).toBeCloseTo(1 - rootAgendaBelief(s, p, root(s, 1)), 12);
    expect(rootCardAccess(s, 'remote-2', root(s, 2), 'remote-2')).toBeCloseTo(1 - rootAgendaBelief(s, p, root(s, 2)), 12);
  });
});

describe('agenda, trap and the rest from one denominator (b1b, M5)', () => {
  it('an unadvanced card\'s trap share is its non-agenda chance over the pool\'s assets and upgrades; an advanced one over the advanceable ones', () => {
    // Traps: Byte! x2 (cannot be advanced), Urtica Cipher (can); assets Byte! x2, Regolith, Urtica; upgrade Drago (can)
    const s = board(POOL, [{ adv: 0, iced: true }, { adv: 2 }]);
    const a1 = remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s, 1));
    const a2 = remoteAgendaOdds(s, s.corp.servers['remote-2'], root(s, 2));
    expect(rootTrapShare(s, root(s, 1), a1, 'check')).toBeCloseTo((1 - a1) * (3 / 5), 12);
    expect(rootTrapShare(s, root(s, 2), a2, 'check')).toBeCloseTo((1 - a2) * (1 / 2), 12);
    // With an any-card placer seen, the advanced card's belief splits over every asset and upgrade
    const t = structuredClone(s); // asked boards are frozen: edit a copy
    seamlessUsed(t);
    const b2 = rootAgendaBelief(t, onePool(t, 'runner'), root(t, 2));
    expect(rootTrapShare(t, root(t, 2), b2, 'belief')).toBeCloseTo((1 - b2) * (3 / 5), 12);
    expect(rootTrapShare(t, root(t, 2), a2, 'check')).toBeCloseTo((1 - a2) * (1 / 2), 12);
  });
});

describe('one random R&D access reads the marks place by place, as rdWorth does (b2, L3)', () => {
  it('an agenda seen before a shuffle counts at 1 / n0 a place, the rest of each place at the zone odds', () => {
    const s = board([...Array(5).fill(HEDGE_FUND), ...POOL], []); // the five HQ cards Hedge Fund: the agendas in R&D
    const card = s.corp.rd.find(c => c.cardCode === OFFWORLD)!;
    const n0 = s.corp.rd.length;
    // Two cards drawn from the top since the shuffle (not the seen one): it is in each of the n places left at 1 / n0
    s.corp.rd = s.corp.rd.filter(c => c !== card).slice(2).concat(card);
    const n = s.corp.rd.length;
    s.corp.rdKnownToRunner = [{ id: card.instanceId, code: OFFWORLD, lo: 0, hi: n - 1, n0 }];
    const odds = zoneAgendaOdds(s).rd;
    const at = (n / n0 + n * (1 - 1 / n0) * odds) / n;
    expect(accessWorth(s, 'rd') / accessWorth(s, 'any')).toBeCloseTo(at / agendaOdds(s).odds, 12);
  });
});

describe('the deal without the owner\'s odds: each root class at its check view (b3)', () => {
  // An advanced slot draws its code uniformly among the fitting ones (runnerReply.ts dealSlots): a first-fit take left
  // every code ahead of it unfitting, so the iced card dealt next was an agenda at 0.339, not 0.476
  it('an iced card, an advanced card and a bare live threat are agendas at remoteAgendaOdds\' rate, over 2,000 deals', () => {
    // remote-1 iced, remote-2 advanced 2, remote-3 bare with a live threat (Seamless Launch in the pool, 10 credits)
    const base = board([...POOL, SEAMLESS], [{ adv: 0, iced: true }, { adv: 2 }, { adv: 0 }]);
    base.corp.credits = 10;
    const view = structuredClone(base); // asked boards are frozen: price a copy, deal from the base
    expect(bareLiveThreat(view, onePool(view, 'runner'))).toBe(true);
    const check = [1, 2, 3].map(k => remoteAgendaOdds(view, view.corp.servers[`remote-${k}`], root(view, k)));
    const N = 2000;
    const hits = [0, 0, 0];
    const rng = createRng(333);
    for (let d = 0; d < N; d++) {
      const v = structuredClone(base);
      dealRunnerUnknowns(v, () => nextFloat(rng));
      [1, 2, 3].forEach((k, i) => void (hits[i] += Number(root(v, k).cardCode === OFFWORLD)));
    }
    // Each rate within 3.5 standard errors of the check view (about 0.04 at these odds)
    hits.forEach((h, i) => expect(Math.abs(h / N - check[i])).toBeLessThan(3.5 * Math.sqrt((check[i] * (1 - check[i])) / N)));
  });
});

describe('R-394: one owner, two views; the Runner\'s view deals at its belief', () => {
  it('rootAgendaChance: the belief and check views are rootAgendaBelief and remoteAgendaOdds; a live threat keeps the check at the pool share', () => {
    const s = board([...POOL, SEAMLESS], [{ adv: 0, iced: true }, { adv: 2 }, { adv: 0 }]);
    s.corp.credits = 10;
    const p = onePool(s, 'runner');
    expect(bareLiveThreat(s, p)).toBe(true);
    for (const k of [1, 2, 3]) {
      expect(rootAgendaChance(s, p, root(s, k), 'belief')).toBe(rootAgendaBelief(s, p, root(s, k)));
      expect(rootAgendaChance(s, p, root(s, k), 'check', k === 3)).toBe(remoteAgendaOdds(s, s.corp.servers[`remote-${k}`], root(s, k)));
    }
    expect(rootAgendaChance(s, p, root(s, 3), 'check', true)).toBe(rootAgendaOdds(s, p, root(s, 3)));
    expect(rootAgendaChance(s, p, root(s, 3), 'belief')).toBeCloseTo(rootAgendaOdds(s, p, root(s, 3)) * BARE_REMOTE_AGENDA_SHARE, 12);
  });

  it('guessRunnerView deals an unadvanced bare card at the belief (the measured bare share), an iced one at its belief, over 600 deals', () => {
    // remote-1 iced, remote-2 bare; before R-394 the bare card was dealt at the pool share (about 0.4 here)
    const base = board(POOL, [{ adv: 0, iced: true }, { adv: 0 }]);
    const view = structuredClone(base);
    const p = onePool(view, 'runner');
    const belief = [1, 2].map(k => rootAgendaBelief(view, p, root(view, k)));
    expect(belief[1]).toBeLessThan(0.1);
    const N = 600;
    const hits = [0, 0];
    for (let k = 0; k < N; k++) {
      const v = guessRunnerView(base, k);
      [1, 2].forEach((j, i) => void (hits[i] += Number(root(v, j).cardCode === OFFWORLD)));
    }
    hits.forEach((h, i) => expect(Math.abs(h / N - belief[i])).toBeLessThan(3.5 * Math.sqrt((belief[i] * (1 - belief[i])) / N) + 0.01));
  });
});

describe('the played cards weigh in the HQ count (R-333; r-d/r333/fit-report.md)', () => {
  const lnC = (x: number, y: number) => (y < 0 || y > x ? -Infinity : Array.from({ length: y }, (_, i) => Math.log(x - i) - Math.log(i + 1)).reduce((a, b) => a + b, 0));
  // The mean of x over HG(n, a, k) on [lo, hi], each count weighted by L(x)^beta (written out, the owner's formula)
  const byHand = (n: number, a: number, k: number, lo: number, hi: number, shown: { cards: number; agendas: number }, beta: number) => {
    let w = 0;
    let s = 0;
    for (let x = lo; x <= hi; x++) {
      const v = Math.exp(lnC(a, x) + lnC(n - a, k - x) + beta * (lnC(x, shown.agendas) + lnC(k - x, shown.cards - shown.agendas)));
      w += v;
      s += v * x;
    }
    return s / w;
  };

  it('is the measured 0.4', () => expect(PLAYED_CARDS_WEIGHT).toBe(0.4));

  it('public non-agendas pull the drawn agenda count down, at the weight (44 cards, 10 agendas, 20 drawn, 12 of 13 public cards non-agendas)', () => {
    const shown = { cards: 13, agendas: 1 };
    const plain = drawnAgendas(44, 10, 20, 1, 8, x => x);
    const weighted = drawnAgendas(44, 10, 20, 1, 8, x => x, shown);
    expect(weighted).toBeLessThan(plain);
    expect(weighted).toBeCloseTo(byHand(44, 10, 20, 1, 8, shown, PLAYED_CARDS_WEIGHT), 9);
    expect(plain).toBeCloseTo(byHand(44, 10, 20, 1, 8, shown, 0), 9);
  });

  it('when no count fits the public cards (L = 0 everywhere), it reads today\'s weights', () => {
    // 15 public cards out of 12 drawn: C(k - x, 14) = 0 for every x
    const shown = { cards: 15, agendas: 1 };
    expect(drawnAgendas(40, 10, 12, 1, 6, x => x, shown)).toBe(drawnAgendas(40, 10, 12, 1, 6, x => x));
  });
});

describe('R-399: an unadvanced card behind two or more ice reads the measured iced-remote factor (both views)', () => {
  it('behind 2 ice: belief and check are the pool share times ICED_REMOTE_AGENDA_FACTOR; behind 1 ice the pool share; bare and advanced cards unchanged', () => {
    expect(ICED_REMOTE_MIN_ICE).toBe(2);
    const s = board(POOL, [{ adv: 0, ice: 2 }, { adv: 0 }, { adv: 2 }, { adv: 0, ice: 1 }]);
    const p = onePool(s, 'runner');
    const odds = rootAgendaOdds(s, p, root(s, 1));
    expect(odds * ICED_REMOTE_AGENDA_FACTOR).toBeLessThan(1);
    expect(rootAgendaChance(s, p, root(s, 1), 'belief')).toBeCloseTo(odds * ICED_REMOTE_AGENDA_FACTOR, 12);
    expect(rootAgendaChance(s, p, root(s, 1), 'check')).toBeCloseTo(odds * ICED_REMOTE_AGENDA_FACTOR, 12);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s, 1))).toBeCloseTo(odds * ICED_REMOTE_AGENDA_FACTOR, 12);
    expect(rootAgendaChance(s, p, root(s, 2), 'belief')).toBeCloseTo(rootAgendaOdds(s, p, root(s, 2)) * BARE_REMOTE_AGENDA_SHARE, 12);
    expect(rootAgendaChance(s, p, root(s, 3), 'check')).toBe(rootAgendaChance(s, p, root(s, 3), 'check', true));
    expect(rootAgendaChance(s, p, root(s, 3), 'belief')).toBeLessThan(1);
    for (const view of ['belief', 'check'] as const) expect(rootAgendaChance(s, p, root(s, 4), view)).toBe(rootAgendaOdds(s, p, root(s, 4)));
  });

  it('capped at 1: a pool of agendas and nothing else to be', () => {
    const s = board(Array(40).fill(OFFWORLD), [{ adv: 0, ice: 2 }]);
    const p = onePool(s, 'runner');
    expect(rootAgendaOdds(s, p, root(s, 1)) * ICED_REMOTE_AGENDA_FACTOR).toBeGreaterThan(1);
    expect(rootAgendaChance(s, p, root(s, 1), 'belief')).toBe(1);
    expect(rootAgendaChance(s, p, root(s, 1), 'check')).toBe(1);
  });

  it('the zones still sum to the pool\'s agendas: the root behind 2 ice takes its agendas from HQ and R&D', () => {
    const s = board(POOL, [{ adv: 0, ice: 2 }]);
    const z = zoneAgendas(s);
    const p = onePool(s, 'runner');
    expect(z.roots).toBeCloseTo(rootAgendaBelief(s, p, root(s, 1)), 12);
    expect(z.hq + z.rd + z.roots + z.archives).toBeCloseTo(poolAgendas(p).length, 9);
  });
});
