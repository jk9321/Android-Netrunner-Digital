/**
 * One owner of the Runner's agenda chance for a facedown remote root card (R-318; step 0 rev 1,
 * netrunner-ai/runner-rework/r-d/agenda-chance-owner/step0-rev1.md): hiddenPool.ts rootCounts gives two views of the
 * same pool counts. The BELIEF (rootAgendaBelief: where the Corp's agendas are) is read by boardNeed, rootCardAccess and
 * the Runner's dealt view; the CHECK (serverOdds.ts remoteAgendaOdds: the price of checking a card) by serverWorth and corpBoardValue's
 * Runner leaf. An advanced card reads the same share in both: the agendas over the agendas and the advanceable cards
 * (rule 1.18.3), seen any-card placers or not (the owner's named approximation for placed counters, rule 1.18.2).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, createRng, nextFloat } from '../src/core';
import { BARE_REMOTE_AGENDA_SHARE, ICED_REMOTE_AGENDA_FACTOR, ICED_REMOTE_MIN_ICE, centralOdds, onePool, poolAgendas, rootAgendaBelief, rootAgendaChance, rootAgendaOdds, zoneAgendaOdds } from '../src/ai/hiddenPool';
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

describe('an advanced card: belief and check are the agendas over the advanceable cards (1.18.3), placer seen or not', () => {
  it('no placer seen', () => {
    const s = board(POOL, [{ adv: 2 }]);
    // 3 Offworld Office (one the root card) against Urtica Cipher and Drago Ivanov: Byte! and Regolith cannot be advanced
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s))).toBe(3 / 5);
    expect(rootAgendaBelief(s, onePool(s, 'runner'), root(s))).toBe(3 / 5);
  });

  it('Seamless Launch faceup in Archives: the belief stays at the advanceable cards', () => {
    const s = board(POOL, [{ adv: 2 }]);
    seamlessUsed(s);
    expect(rootAgendaBelief(s, onePool(s, 'runner'), root(s))).toBe(3 / 5);
    expect(remoteAgendaOdds(s, s.corp.servers['remote-1'], root(s))).toBe(3 / 5);
  });
});

describe('unadvanced roots read the pool less the advanced roots\' expected cards (S4)', () => {
  it('the roots never hold more agendas than the pool: small pool, mixed roots and facedown Archives', () => {
    // 2 agendas in HQ and R&D plus the roots' own Offworld Offices
    const s = board([OFFWORLD, OFFWORLD, URTICA, DRAGO, REGOLITH], [{ adv: 2 }, { adv: 3 }, { adv: 0 }, { adv: 0, iced: true }]);
    s.corp.archives.faceDown.push(s.corp.hq.pop()!);
    const p = onePool(s, 'runner');
    const inRoots = [1, 2, 3, 4].reduce((n, k) => n + rootAgendaBelief(s, p, root(s, k)), 0);
    expect(inRoots).toBeLessThanOrEqual(poolAgendas(p).length + 1e-9);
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
    expect(bareLiveThreat(s, p, root(s))).toBe(true);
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
    expect(rootTrapShare(s, root(s, 1), a1)).toBeCloseTo((1 - a1) * (3 / 5), 12);
    expect(rootTrapShare(s, root(s, 2), a2)).toBeCloseTo((1 - a2) * (1 / 2), 12);
    // With an any-card placer seen, the advanced card still splits over the advanceable assets and upgrades
    const t = structuredClone(s); // asked boards are frozen: edit a copy
    seamlessUsed(t);
    const b2 = rootAgendaBelief(t, onePool(t, 'runner'), root(t, 2));
    expect(b2).toBe(a2);
    expect(rootTrapShare(t, root(t, 2), b2)).toBeCloseTo((1 - b2) * (1 / 2), 12);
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
    expect(bareLiveThreat(view, onePool(view, 'runner'), root(view, 3))).toBe(true);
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
    expect(bareLiveThreat(s, p, root(s, 3))).toBe(true);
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

describe('R-476: an unseen HQ or R&D card reads the pool\'s odds (r-d/r476/step2/offline.md)', () => {
  it('HQ and R&D read the pool\'s central odds, on a board with roots, facedown Archives and a seen HQ card', () => {
    const s = board(POOL, [{ adv: 0, iced: true }, { adv: 2 }]);
    s.corp.archives.faceDown.push(s.corp.hq.pop()!);
    const pooled = centralOdds(onePool(s, 'runner')).odds;
    expect(pooled).toBeGreaterThan(0);
    expect(zoneAgendaOdds(s)).toEqual({ hq: pooled, rd: pooled });
  });

  it('the dealt view deals HQ type-blind: over 2,000 deals an unseen HQ card is an agenda at about the share the deal gives R&D', () => {
    // A late board: most of R&D gone, HQ's 5 cards unseen. The deal is one shuffle over HQ, R&D and facedown Archives
    const base = board(POOL, []);
    base.corp.rd.splice(0, base.corp.rd.length - 12);
    const N = 2000;
    let hq = 0, rd = 0;
    for (let k = 0; k < N; k++) {
      const v = guessRunnerView(base, k);
      hq += v.corp.hq.filter(c => c.cardCode === OFFWORLD || c.cardCode === BYTE).length;
      rd += v.corp.rd.filter(c => c.cardCode === OFFWORLD || c.cardCode === BYTE).length;
    }
    const perHq = hq / (N * base.corp.hq.length), perRd = rd / (N * base.corp.rd.length);
    expect(Math.abs(perHq - perRd)).toBeLessThan(0.03);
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

  it("a card that has sat a whole Corp turn behind 2 ice keeps the pool's share; one installed on the Corp's last turn reads the factor", () => {
    const s = board(POOL, [{ adv: 0, ice: 2 }]);
    for (const [installed, factor] of [['5-corp', ICED_REMOTE_AGENDA_FACTOR], ['4-corp', 1]] as const) {
      const at = structuredClone(s);
      at.turnNumber = 5;
      root(at, 1).installedTurn = installed;
      const p = onePool(at, 'runner');
      const pool = rootAgendaOdds(at, p, root(at, 1));
      for (const view of ['belief', 'check'] as const) expect(rootAgendaChance(at, p, root(at, 1), view)).toBeCloseTo(pool * factor, 12);
    }
  });

  it('capped at 1: a pool of agendas and nothing else to be', () => {
    const s = board(Array(40).fill(OFFWORLD), [{ adv: 0, ice: 2 }]);
    const p = onePool(s, 'runner');
    expect(rootAgendaOdds(s, p, root(s, 1)) * ICED_REMOTE_AGENDA_FACTOR).toBeGreaterThan(1);
    expect(rootAgendaChance(s, p, root(s, 1), 'belief')).toBe(1);
    expect(rootAgendaChance(s, p, root(s, 1), 'check')).toBe(1);
  });
});
