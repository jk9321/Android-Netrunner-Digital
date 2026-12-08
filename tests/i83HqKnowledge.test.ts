import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, KnownHandCard, actingSide, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { certainCounts, certainHandCards, certainInHand, revealInHand, sureCount, sureInHand, updateHandKnowledge } from '../src/core/engine/helpers';
import { updateRdKnowledge } from '../src/core/engine/rdKnowledge';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { createAgent } from '../src/ai';
import { hqAgendaOdds, serverValue } from '../src/ai/runs';
import { planWith, tuning } from '../src/ai/synergy';
import { withDiagnostics } from '../src/ai/diagnostics';
import { giveCard, newGame, play } from './helpers';
import { sureSoundness } from '../scripts/engine-fuzz-check';

// I83 (issue #83; brief netrunner-ai/runner-rework/briefs/rc1-cp2-i83-hq-knowledge.md rev 1). What the Runner surely
// knows is still in HQ, over many codes at once: one maximum matching between the unseen departures and the seen cards
// they could have been (rules 1.12.3: a card gone to a hidden place is not followed; 4.6.6d, e, 10.2.3a: where it went is
// open; 10.2.2b: nothing else is learnt). Per code, one facedown discard took every singleton seen card out.

const SG = { hedgeFund: '30075', palisade: '30072', regolith: '30071', nico: '30037', seamless: '30040' };

const entry = (code: string, lost?: KnownHandCard['lost'], id = code): KnownHandCard => ({ id, code, ...(lost ? { lost } : {}) });

describe('I83 sureCount: one matching over the departures', () => {
  it('three seen singletons and one facedown discard: two are surely there, though no code is (red team finding 2)', () => {
    const list = [entry(SG.hedgeFund, { any: 1 }), entry(SG.palisade, { any: 1 }), entry(SG.regolith, { any: 1 })];
    expect(certainCounts(list)).toEqual([]);
    expect(sureCount(list, () => true)).toBe(2);
  });

  it('a departure is one event: entries seen before and after it share it, the older one cannot be charged twice', () => {
    // Seen A, a discard, seen B, a discard: two departures, both could be A, only the second could be B
    const list = [entry(SG.hedgeFund, { any: 2 }), entry(SG.palisade, { any: 1 })];
    expect(sureCount(list, () => true)).toBe(0);
    const one = [entry(SG.hedgeFund, { any: 1 }), entry(SG.palisade, { any: 1 })];
    expect(sureCount(one, () => true)).toBe(1);
  });

  it('a departure takes only a card its place allows (4.6.6d, e): an ice install is no operation, a remote install no ice', () => {
    const ops = [entry(SG.hedgeFund, { ice: 2 }), entry(SG.seamless, { ice: 2 })];
    expect(sureCount(ops, () => true)).toBe(2);
    const mixed = [entry(SG.hedgeFund, { root: 1 }), entry(SG.palisade, { root: 1 }), entry(SG.nico, { root: 1 })];
    // Only the asset could be the remote install
    expect(sureCount(mixed, () => true)).toBe(2);
    expect(sureCount(mixed, e => e.code === SG.nico)).toBe(0);
  });

  it('per code it is certainCounts (its fast path), on every human-game board, both hands', { timeout: 20_000 }, () => {
    let boards = 0;
    for (const [, s] of humanTurnStarts()) {
      for (const list of [s.corp.knownToRunner ?? [], s.runner.knownToCorp ?? []]) {
        const codes = new Set(list.map(e => e.code));
        const fast = new Map(certainCounts(list));
        for (const code of codes) expect(sureCount(list, e => e.code === code)).toBe(fast.get(code) ?? 0);
        boards++;
      }
    }
    expect(boards).toBeGreaterThan(1500);
  });
});

/** Every turn start (the active side to act, no run, no prompt) of every human-game file that replays, keyed file@move. */
function humanTurnStarts(): [string, GameState][] {
  const out: [string, GameState][] = [];
  const dir = 'tests/fixtures/human-games';
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const seen = new Set<string>();
    for (const [i, move] of (report.moves as GameAction[]).entries()) {
      const key = `${s.activePlayer}${s.turnNumber}`;
      if (!seen.has(key) && !s.activeRun && s.pendingPrompts.length === 0 && actingSide(s) === s.activePlayer) {
        seen.add(key);
        out.push([`${f}@${i}`, s]);
      }
      try {
        s = executeAction(s, move);
      } catch {
        break;
      }
    }
  }
  return out;
}

describe('I83 the walk: departures by kind, and the list kept whole (red team finding 3)', () => {
  function act(s: GameState, change: (next: GameState) => void): GameState {
    const next = structuredClone(s);
    change(next);
    updateHandKnowledge(s, next, updateRdKnowledge(s, next));
    return next;
  }
  /** HQ of three cards, all seen by the Runner (an asset, an operation, an ice). */
  function board(): GameState {
    const s = newGame();
    s.corp.hq = [createCardInstance(s, SG.nico), createCardInstance(s, SG.hedgeFund), createCardInstance(s, SG.palisade)];
    revealInHand(s, 'corp', s.corp.hq);
    return act(s, () => {});
  }
  const sure = (s: GameState) => sureInHand(s, 'corp', () => true);

  it('a facedown discard (5.5.2a, 4.4.6b): any seen card could be it, so two of three are sure, none by code', () => {
    const s = act(board(), n => n.corp.archives.faceDown.push(...n.corp.hq.splice(1, 1)));
    expect(certainInHand(s, 'corp')).toEqual([]);
    expect(sure(s)).toBe(2);
  });

  it('a facedown install in a remote root (4.6.6e): only the asset could be it, the operation and the ice stay sure', () => {
    const s = act(board(), n => (n.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [], root: n.corp.hq.splice(0, 1) }));
    expect(new Map(certainInHand(s, 'corp'))).toEqual(new Map([[SG.hedgeFund, 1], [SG.palisade, 1]]));
    expect(sure(s)).toBe(2);
  });

  it('a seen card trashed faceup is no loss: it surfaces and is forgotten by name, the rest stay sure', () => {
    const s = act(board(), n => n.corp.archives.faceUp.push(...n.corp.hq.splice(1, 1)));
    expect(new Map(certainInHand(s, 'corp'))).toEqual(new Map([[SG.nico, 1], [SG.palisade, 1]]));
    expect(sure(s)).toBe(2);
  });

  it('the hand shrinking below the list keeps the list whole: the discards are charged once, not again by a cut', () => {
    // Two facedown discards from three seen cards: the list keeps all three (each charged two departures), one is sure
    let s = act(board(), n => n.corp.archives.faceDown.push(...n.corp.hq.splice(0, 1)));
    s = act(s, n => n.corp.archives.faceDown.push(...n.corp.hq.splice(0, 1)));
    expect(s.corp.knownToRunner).toHaveLength(3);
    expect(s.corp.hq).toHaveLength(1);
    expect(sure(s)).toBe(1);
  });

  it('seen, shrink, grow (lockstep commit 1\'s moves): a remote install takes the asset, a draw brings the older copy back', () => {
    // HQ: two copies of an operation and an asset, all seen. The install (4.6.6e) can only be the asset: once HQ is 2 the
    // per-code readers take the newest two entries (one copy sure), once a draw makes it 3 the older copy is back (two sure)
    let s = newGame();
    s.corp.hq = [createCardInstance(s, SG.hedgeFund), createCardInstance(s, SG.hedgeFund), createCardInstance(s, SG.nico)];
    revealInHand(s, 'corp', s.corp.hq);
    s = act(s, () => {});
    s = act(s, n => (n.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [], root: n.corp.hq.splice(2, 1) }));
    expect(sureSoundness(s)).toEqual([]);
    const shrunk = new Map(certainInHand(s, 'corp')).get(SG.hedgeFund) ?? 0;
    s = act(s, n => n.corp.hq.push(n.corp.rd.shift()!));
    expect(sureSoundness(s)).toEqual([]);
    expect(new Map(certainInHand(s, 'corp')).get(SG.hedgeFund)).toBe(2);
    expect(shrunk).toBeLessThanOrEqual(2);
    expect(sureInHand(s, 'corp', c => c === SG.hedgeFund)).toBe(2);
  });
});

describe('I83 soundness gate: the sure counts never exceed the seen cards truly there (coordinator rulings 11-30)', () => {
  it('every step of every human-game file, both hands: per code, all, agendas, non-agendas, each type', () => {
    let steps = 0;
    for (const f of readdirSync('tests/fixtures/human-games').filter(f => f.endsWith('.json')).sort()) {
      const report = JSON.parse(readFileSync(`tests/fixtures/human-games/${f}`, 'utf8'));
      let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
      if (report.startStops) s = { ...s, stops: report.startStops };
      for (const [i, move] of (report.moves as GameAction[]).entries()) {
        try {
          s = executeAction(s, move);
        } catch {
          break;
        }
        expect(sureSoundness(s), `${f}@${i + 1}`).toEqual([]);
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(9000);
  });

  it('batch deal 2931 T5 (lockstep commit 1): the entry the cut took returns, 35077 is 2 sure, both are there', () => {
    // tests/fixtures/i83/batch-2931-t5.json: beta 9be4230's self-play game of the deal, 73 moves
    // (scripts/runner-rework/i83/dump-deal.ts); beta's cut left one 35077 certain here, the whole list gives two
    const d = JSON.parse(readFileSync('tests/fixtures/i83/batch-2931-t5.json', 'utf8'));
    const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
    const corp = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
    const runner = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
    let s: GameState = { ...createInitialGameState(deckGameSetup(d.seed, corp, runner)), stops: d.stops };
    for (const m of d.moves as GameAction[]) {
      s = executeAction(s, m);
      expect(sureSoundness(s)).toEqual([]);
    }
    expect(s.turnNumber).toBe(5);
    expect(new Map(certainInHand(s, 'corp')).get('35077')).toBe(2);
    expect(s.corp.hq.filter(c => c.cardCode === '35077')).toHaveLength(2);
  });
});

describe('I83 the per-code readers (Corp coordinator pin 1: certainHandCards on the step-1 boards)', () => {
  it('certainHandCards is beta\'s on every human-game board, both hands, but for the nine HQ boards where the hand grew back', { timeout: 20_000 }, () => {
    // tests/fixtures/i83/certain-hand-base.json: beta 9be4230's certainHandCards at the same boards
    // (scripts/runner-rework/i83/hand-base.ts). With the cut gone, an entry the cut took comes back into the newest
    // entries when HQ grows again: nine boards, all HQ, each a superset (more sure cards, still sure: Hall per code).
    // X-05: keys moved with their boards in the rewritten replays (an order question adds a move, report-45 lost one the
    // closed window no longer asks; scripts/x05/rewrite-move-fixtures.ts). X-09: report-23 after 269 and report-50 after 49
    // moved back one (Poétrï's order question no longer offered; scripts/x05/rewrite-x09.ts)
    // A human game added later is not pinned unless its boards are added to the base (report-90 was).
    const base: Record<string, string> = JSON.parse(readFileSync('tests/fixtures/i83/certain-hand-base.json', 'utf8'));
    const grew = new Set(['report-17.json@180:corp', 'report-17.json@202:corp', 'report-17.json@210:corp', 'report-17.json@215:corp', 'report-18.json@323:corp', 'report-48.json@58:corp', 'report-48.json@76:corp', 'report-48.json@80:corp', 'report-48.json@92:corp']);
    const pinnedFiles = new Set(Object.keys(base).map(k => k.split('@')[0]));
    let n = 0;
    for (const [key, s] of humanTurnStarts()) {
      for (const owner of ['corp', 'runner'] as const) {
        const k = `${key}:${owner}`;
        if (!(k in base) && !pinnedFiles.has(key.split('@')[0])) continue; // a human game added after the base was made
        const now = certainHandCards(s, owner).map(c => c.instanceId);
        const was = base[k].split(',').filter(Boolean);
        if (grew.has(k)) {
          expect(now).toEqual(expect.arrayContaining(was));
          expect(now.length).toBeGreaterThan(was.length);
        } else expect(now.join(','), k).toBe(base[k]);
        n++;
      }
    }
    expect(n).toBe(Object.keys(base).length);
  });
});

describe('I83 Peer Review hides what the Runner is not sure of (Corp review C1, R-C1 review R1)', () => {
  const peerReview = '35055';
  const offworld = '30067';
  const hidePick = (s: GameState) => (createAgent('corp', 'normal').chooseAction(s) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>).choice;

  it('batch 2661 T12: Offworld Office seen before two remote installs is not known, so it stays hidden', () => {
    // tests/fixtures/i83/batch-2661-t12-peer-review.json: beta 9be4230's game to the Peer Review prompt (178 moves,
    // scripts/runner-rework/i83/dump-deal.ts). The whole list holds Offworld, but two root installs since could each
    // have been it (4.6.6e), so the Runner can't be sure it is in HQ: read by knownInHand's ids it was revealed
    const d = JSON.parse(readFileSync('tests/fixtures/i83/batch-2661-t12-peer-review.json', 'utf8'));
    const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
    const corp = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
    const runner = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
    let s: GameState = { ...createInitialGameState(deckGameSetup(d.seed, corp, runner)), stops: d.stops };
    for (const m of d.moves as GameAction[]) s = executeAction(s, m);
    expect(s.pendingPrompts[0]).toMatchObject({ id: 'prompt-26', source: { cardCode: peerReview, step: 'hide' } });
    expect(s.corp.knownToRunner?.some(e => e.code === offworld)).toBe(true);
    expect(certainHandCards(s, 'corp')).toEqual([]);
    const off = s.corp.hq.find(c => c.cardCode === offworld)!;
    expect(hidePick(s)).toEqual({ kind: 'effect_cards', cardInstanceIds: [off.instanceId] });
  });

  it('a board where the Runner truly knows the agenda: it is revealed, an unknown card is hidden', () => {
    const fresh = () => {
      const s = newGame();
      s.activePlayer = 'corp';
      s.phase = 'corp_turn';
      s.corp.clicks = 1;
      s.corp.credits += 10;
      s.corp.hq = [createCardInstance(s, offworld), createCardInstance(s, SG.hedgeFund), createCardInstance(s, SG.palisade)];
      return s;
    };
    const seen = fresh();
    revealInHand(seen, 'corp', [seen.corp.hq[0]]);
    const known = play(seen, 'corp', giveCard(seen, 'corp', peerReview));
    expect(certainHandCards(known, 'corp').map(c => c.cardCode)).toEqual([offworld]);
    const hidden = hidePick(known);
    expect(hidden).toMatchObject({ kind: 'effect_cards' });
    expect((hidden as { cardInstanceIds: string[] }).cardInstanceIds).not.toContain(known.corp.hq.find(c => c.cardCode === offworld)!.instanceId);
    // Unseen, the same agenda is the card kept hidden
    const unseen = fresh();
    const blind = play(unseen, 'corp', giveCard(unseen, 'corp', peerReview));
    expect((hidePick(blind) as { cardInstanceIds: string[] }).cardInstanceIds).toEqual([blind.corp.hq.find(c => c.cardCode === offworld)!.instanceId]);
  });
});

describe('I83 report-83 (issue #83): the Runner and an HQ it has seen', () => {
  const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-83.json', 'utf8'));
  const at = (move: number): GameState => {
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
    return s;
  };

  // R-C2 Part 2a moved this pin (it read "and the Runner draws"). The draw led on its line: draw, install, then run HQ at
  // two clicks. That HQ row spends both clicks (n = 2), and on the board's scale it now charges both (0.919 -> -0.594 on
  // that board), so the draw line ends with credits and falls below the credit and HQ lines, which tie (24.429, as before
  // 2a). The tie decides the pick (the credit, first in the intake), as at T11 below: the pin is the issue's own, HQ is
  // not run first, and the HQ line is not above the credit-first line
  it('T10 start: three of the five seen cards are surely there, HQ reads 0.06 not 0.15, and the Runner does not run HQ', () => {
    const s = at(182);
    expect(s.turnNumber).toBe(10);
    expect(certainInHand(s, 'corp')).toEqual([]);
    expect(sureInHand(s, 'corp', () => true)).toBe(3);
    expect(hqAgendaOdds(s, 0.15)).toBeCloseTo(0.06, 2);
    const lines: Record<string, number> = {};
    let pick: GameAction | undefined;
    withDiagnostics(d => {
      d.onCandidates = (side, values, actions) => {
        if (side === 'runner') actions.forEach((a, i) => (lines[a.type === 'INITIATE_RUN' ? a.targetServerId : a.type] ??= values[i]));
      };
      pick = createAgent('runner', 'normal').chooseAction(s);
    });
    // Untangle U5 V1-5 (arm Ab): installed ice leaves the central count and the draw line leads again (DRAW_CARD): the
    // issue's own bar stands, HQ is not run first and its line is not above the credit line
    expect(pick).not.toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'hq' });
    expect(lines.hq).toBeLessThanOrEqual(lines.GAIN_CREDIT + 1e-9);
  });

  it('0.5 ** repeat is an L-48 debt (plan.runnerDebts.hqRepeat): on is today\'s price, off removes the discount', () => {
    // Rev 1 F8: deleting it made report-83 run HQ 3 times at T10 and 4 at T11; kept, with its off switch (Jeff 11-30 23:30Z)
    const s = at(182);
    const again: GameState = { ...s, runsThisTurn: [{ server: 'hq', successful: true }] };
    const was = tuning.plan;
    const on = [serverValue(s, 'hq'), serverValue(again, 'hq')];
    try {
      tuning.plan = planWith(was, ['runnerDebts.hqRepeat']);
      const off = [serverValue(s, 'hq'), serverValue(again, 'hq')];
      expect(on[0]).toBeGreaterThan(0);
      expect(off[0]).toBe(on[0]); // a first run is not discounted either way
      expect(on[1]).toBeCloseTo(on[0] / 2, 9);
      expect(off[1]).toBeCloseTo(off[0], 9);
    } finally {
      tuning.plan = was;
    }
  });

  // Was known-failing (brief rev 1 bar 1; tracker R-179): at T11 the planner's line that starts with a run stopped with two
  // clicks unspent (a second run event after the run ended the line), and the leaf priced that end above the full
  // gain-credit line (12.37 against 6.67 on beta 54738d0; scripts/runner-rework/i83/t11.ts). R-C2 Part 1e: the line drops a
  // row that begins a second run (direct, or at its server prompt's answer) and takes the next row of that board's ranking,
  // so the HQ line spends its clicks and ends on the credit-first line's own end board: the two lines tie (6.668). A tie
  // decides the pick (the credit, first in the intake), so the pin is restated to the trace (R-C2 Part 1 brief rev 1, 1e):
  // the HQ line is no longer above the credit-first line
  it('T11 start: the planner\'s HQ line is not above the credit-first line (R-179: it no longer ends with clicks unspent)', () => {
    const s = at(200);
    expect(s.turnNumber).toBe(11);
    const lines: Record<string, number> = {};
    withDiagnostics(d => {
      d.onCandidates = (side, values, actions) => {
        if (side === 'runner') actions.forEach((a, i) => (lines[a.type === 'INITIATE_RUN' ? a.targetServerId : a.type] ??= values[i]));
      };
      createAgent('runner', 'normal').chooseAction(s);
    });
    expect(lines.hq).toBeDefined();
    expect(lines.GAIN_CREDIT).toBeDefined();
    expect(lines.hq).toBeLessThanOrEqual(lines.GAIN_CREDIT + 1e-9);
  });
});
