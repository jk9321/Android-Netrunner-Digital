import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { effectDrawWorth } from '../src/ai/effectDraw';
import { evaluate } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { iceWorth } from '../src/ai/iceValues';
import { asideAnswer } from '../src/ai/searchUse';
import { gripInstaller, gripLeft, gripUse, gripUseSpent, handTrojans } from '../src/ai/keptInstall';
import { K } from '../src/ai/params';
import { GameRunner } from '../src/ai/playout';
import { P, asSide } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { runOutcome } from '../src/ai/runner/read';
import { plannedFetch } from '../src/ai/runner/runInstall';
import { GameAction, GameState, actingSide, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getCardDefinition, getLegalActions, hasKeyword } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';

/**
 * A trojan in the grip while Umbrella ("This breaker can only interact with ice hosting a trojan") is installed opens one
 * rezzed ice in the standing price (keptInstall.ts openedIce). The board: a person's game #147 at Muse's search on turn 6.
 */
const UMBRELLA = '34027';
/** Every board of a person's recorded game, the first after its first move. */
function boardsOf(game: number): GameState[] {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  return r.moves.map((m: GameAction) => (s = executeAction(s, m)));
}
/** The install from the hand the run's line on `server` plans, if any. */
const planned = (s: GameState, server: string) => {
  const line = runLine(s, server, {});
  return line.refused ? undefined : line.line.flatMap(x => (x.kind === 'fetch' && x.card === null ? [x] : []))[0];
};
const atSearch = (): GameState => boardsOf(147)[77];
/** The board after the search takes the program titled `name`. */
function taking(s: GameState, name: string): GameState {
  const a = getLegalActions(s, 'runner').find(x => x.type === 'RESOLVE_PROMPT' && x.choice.kind === 'effect_cards' && x.choice.cardInstanceIds.some(id => cardDef(findCardAnywhere(s, id)!).title === name));
  return executeAction(s, a!);
}
const asked = <T>(s: GameState, side: 'runner' | 'corp', fn: () => T): T => asSide(side, () => inDecision(s, side, fn));
const rezzed = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed));
const noTrojans = (s: GameState): GameState => ({ ...s, runner: { ...s.runner, grip: s.runner.grip.filter(c => !hasKeyword(c, 'trojan')) } });

describe('a trojan in the grip with Umbrella installed', () => {
  it('makes the search worth more for Umbrella than for one more trojan', () => {
    const s = atSearch();
    const umbrella = taking(s, 'Umbrella');
    const slap = taking(s, 'Slap Vandal');
    expect(asked(s, 'runner', () => evaluate(umbrella, 'runner'))).toBeGreaterThan(asked(s, 'runner', () => evaluate(slap, 'runner')));
  });

  it('lowers one rezzed ice at most for each trojan, and none without Umbrella', () => {
    const s = structuredClone(taking(atSearch(), 'Umbrella'));
    const lowered = (b: GameState) => {
      const bare = noTrojans(b);
      return asked(b, 'runner', () => rezzed(b).filter(i => iceWorth(bare, i, 'runner') - iceWorth(b, i, 'runner') > 0.5).length);
    };
    const held = asked(s, 'runner', () => handTrojans(s).length);
    expect(held).toBeGreaterThan(0);
    expect(lowered(s)).toBeGreaterThan(0);
    expect(lowered(s)).toBeLessThanOrEqual(held);
    const without = structuredClone(s);
    without.runner.rig.programs = without.runner.rig.programs.filter(c => c.cardCode !== UMBRELLA);
    expect(asked(without, 'runner', () => handTrojans(without))).toEqual([]);
  });

  it("is not read in the Corp's decision: the grip is hidden from it", () => {
    const s = taking(atSearch(), 'Umbrella');
    expect(asked(s, 'corp', () => handTrojans(s))).toEqual([]);
  });
});

/** Arissana: "Once per turn, 0 credits: Install 1 program from your grip. Use this ability only during a run", trashed as the run ends unless it is a trojan. */
describe('a program of the grip installed during a run', () => {
  const ARISSANA_USED = 'Runner used Arissana Rocha Nahu';

  it("runs first and puts the trojan on the ice it meets, once a turn: game #147's last turn", () => {
    const boards = boardsOf(147);
    const runner = createAgent('runner', 'normal') as ReturnType<typeof createAgent> & { runnerContext(): { remember(s: GameState): void } };
    const at = boards.findIndex(s => s.turnNumber === 11 && s.activePlayer === 'runner' && s.runner.clicks > 0 && !activePrompt(s));
    for (const s of boards.slice(0, at + 1)) if (s.activePlayer === 'runner') runner.runnerContext().remember(s);
    const s = structuredClone(boards[at]);
    const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner });
    while (!g.state.winner && g.state.turnNumber === 11 && g.state.activePlayer === 'runner' && g.step());
    const log = g.state.log.slice(boards[at].log.length).map(l => l.message);
    const run = log.findIndex(m => m.startsWith('Runner initiated a run'));
    expect(log.findIndex(m => m.startsWith(ARISSANA_USED))).toBeGreaterThan(run);
    expect(log.filter(m => m.startsWith(ARISSANA_USED))).toHaveLength(1);
    expect(g.state.runner.score).toBeGreaterThan(boards[at].runner.score);
  }, 60_000);

  /** The recorded encounters where the step would install a trojan, and the boards the engine leaves. */
  const played = [142, 143, 144, 146].flatMap(game => {
    const seen = new Set<string>();
    return boardsOf(game).flatMap(s => {
      const id = s.activeRun?.encounter?.iceId;
      if (!id || activePrompt(s) || seen.has(`${s.turnNumber}${id}`)) return [];
      return asked(s, 'runner', () => {
        const use = gripUse(s, findCardAnywhere(s, id)!);
        if (!use || !hasKeyword(use.program, 'trojan')) return [];
        seen.add(`${s.turnNumber}${id}`);
        const plan = plannedFetch(s, getLegalActions(s, 'runner'), id, { card: s.runner.identity.instanceId, program: use.program.cardCode, trash: use.trash?.instanceId });
        // A question beside the install (LilyPAD's draw) has its own answer
        const beside = (x: GameState): GameState => { const a = asideAnswer(x); return a ? beside(executeAction(x, a)) : x; };
        let b = beside(executeAction(s, plan!.action));
        for (const a of plan!.answers) {
          const answer = getLegalActions(b, 'runner').find(x => x.type === 'RESOLVE_PROMPT' && (a.card ? x.choice.kind === 'effect_cards' && JSON.stringify(x.choice.trashFirst ?? []) === JSON.stringify(a.trash) && x.choice.cardInstanceIds.some(c => findCardAnywhere(b, c)?.cardCode === a.card) : x.choice.kind === 'effect_choice' && x.choice.optionId === a.option));
          b = beside(executeAction(b, answer!));
        }
        return [{ game, s, b, ice: findCardAnywhere(s, id)!, use, searched: !s.runner.grip.some(c => c.cardCode === use.program.cardCode) }];
      });
    });
  });
  // Brought by a search card of the hand (Muse), or from the hand itself
  const met = played.filter(m => !m.use.trash && !m.searched);

  it('trashes for its memory the program the line chose, no other', () => {
    const full = played.filter(m => m.use.trash);
    expect(full.length).toBeGreaterThanOrEqual(3);
    for (const { game, s, b, use } of full) {
      const gone = s.runner.rig.programs.filter(c => !b.runner.rig.programs.some(x => x.instanceId === c.instanceId));
      expect(gone.map(c => c.instanceId), `#${game} T${s.turnNumber}`).toEqual([use.trash!.instanceId]);
    }
  });

  it('is left out first where the run has too many lines to walk: never worth less than the run without it', () => {
    const { s } = met[0];
    const server = s.activeRun!.server;
    let coarse = 0;
    for (let budget = 1; budget <= 4096; budget *= 2) {
      const [with_, without] = [s, gripUseSpent(s, s.runner.identity)].map(b => asked(b, 'runner', () => runLine(b, server, {}, { budget })));
      expect(with_.worth, `budget ${budget}`).toBeGreaterThanOrEqual(without.worth - 1e-9);
      if (with_.worth === without.worth) coarse++;
    }
    expect(coarse).toBeGreaterThan(0);
  });

  it('is worth what the board the engine leaves is worth more once the run is over, the credits apart', () => {
    let [same, trashed] = [0, 0];
    for (const { game, s, b, use } of played) {
      // A card drawn is priced at the rate, not as the card it turned out to be
      if (b.runner.stack.length < s.runner.stack.length) continue;
      // The search card is trashed as the run ends, unless it is a trojan
      const ends = new Set(b.activeRun!.trashAtRunEnd);
      const over = (x: GameState): GameState => ({ ...x, activeRun: null, runner: { ...x.runner, credits: s.runner.credits, heap: [...x.runner.heap, ...x.runner.rig.programs.filter(c => ends.has(c.instanceId))], rig: { ...x.runner.rig, programs: x.runner.rig.programs.filter(c => !ends.has(c.instanceId)) } } });
      const gain = asked(s, 'runner', () => evaluate(over(b), 'runner') - evaluate(over(s), 'runner'));
      expect(Math.abs(use.worth - gain), `#${game} T${s.turnNumber}`).toBeLessThanOrEqual(asked(s, 'runner', () => P(K.click)));
      same++;
      if (use.trash) trashed++;
    }
    expect(same).toBeGreaterThanOrEqual(8);
    expect(trashed).toBeGreaterThanOrEqual(3);
  });

  it('is worth the same planned just before the run and at the ice', () => {
    const g = JSON.parse(readFileSync('tests/fixtures/hand-trojan-game.json', 'utf8'));
    const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
    let low: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
    for (const m of g.moves) low = executeAction(low, m);
    // Two cards in hand, where the clicks left weigh most; then two of a person's boards
    const starts: [GameState, string][] = [[low, 'remote-8']];
    for (const game of [143, 146]) {
      for (const b of boardsOf(game)) {
        if (b.activePlayer !== 'runner' || b.activeRun || b.runner.clicks < 1 || b.pendingPrompts.length || b.priority) continue;
        const at = Object.entries(b.corp.servers).find(([, v]) => v.ice.length && v.ice.at(-1)!.isRezzed && asked(b, 'runner', () => !!gripUse(b, v.ice.at(-1)!)));
        if (!at) continue;
        starts.push([b, at[0]]);
        break;
      }
    }
    expect(starts).toHaveLength(3);
    const corp = createAgent('corp', 'normal');
    for (const [before, server] of starts) {
      let s = executeAction(before, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
      while (s.activeRun && !s.activeRun.encounter) s = executeAction(s, actingSide(s) === 'corp' ? corp.chooseAction(s) : { type: 'CONTINUE_RUN', player: 'runner' });
      const ice = findCardAnywhere(s, s.activeRun!.encounter!.iceId)!;
      const [first, there] = [before, s].map(b => asked(b, 'runner', () => gripUse(b, ice)));
      expect(first, server).toBeDefined();
      expect(there?.program.cardCode).toBe(first!.program.cardCode);
      expect(there!.worth).toBeCloseTo(first!.worth, 5);
    }
  });

  it('spends the counters of the break it makes, so the line is worth the same before the install and after it', () => {
    const games = JSON.parse(readFileSync('tests/fixtures/hand-counters.json', 'utf8')) as { seed: number; corp: string; runner: string; server: string; moves: GameAction[] }[];
    const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
    expect(games).toHaveLength(4);
    for (const g of games) {
      let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
      for (const m of g.moves) s = executeAction(s, m);
      const ice = findCardAnywhere(s, s.activeRun!.encounter!.iceId)!;
      const asks = (b: GameState) => asked(b, 'runner', () => runLine(b, g.server, {}));
      const there = asks(s);
      const use = asked(s, 'runner', () => gripUse(s, ice))!;
      expect(use, String(g.seed)).toBeDefined();
      const placed = asked(s, 'runner', () => gripLeft(s, ice.instanceId, use.program, use.trash));
      const after = asks({ ...placed, runner: { ...placed.runner, credits: placed.runner.credits - use.fetch } });
      expect(there.refused === undefined && after.refused === undefined, String(g.seed)).toBe(true);
      if (there.refused !== undefined || after.refused !== undefined) continue;
      // The rest of the counters does not take the run on: neither line reaches, before the install as after it
      expect(there.reaches, String(g.seed)).toBe(after.reaches);
      expect(Math.abs(there.worth - after.worth), String(g.seed)).toBeLessThan(P(K.click));
    }
  });

  it('charges the program trashed for it, and what that one hosts, once: in its worth', () => {
    // Propeller with GAMEDRAGON Pro on it is trashed for Chromatophores
    const g = JSON.parse(readFileSync('tests/fixtures/hand-trashed-host.json', 'utf8')) as { seed: number; corp: string; runner: string; server: string; moves: GameAction[] };
    const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
    let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
    for (const m of g.moves) s = executeAction(s, m);
    // Without the other programs it could trash first; their memory stays taken
    s = structuredClone(s);
    s.runner.rig.programs = s.runner.rig.programs.filter(c => !['Revolver', 'Muse'].includes(cardDef(c).title));
    asked(s, 'runner', () => {
      const line = runLine(s, g.server, {});
      expect(line.refused).toBeUndefined();
      const step = line.refused === undefined ? line.line.find(x => x.kind === 'fetch') : undefined;
      if (line.refused !== undefined || step?.kind !== 'fetch') throw new Error('no install planned');
      expect(step.trash).toBeDefined();
      const use = gripUse(s, findCardAnywhere(s, step.ice)!)!;
      expect(s.runner.rig.hardware.some(h => h.hostedOnId === use.trash!.instanceId)).toBe(true);
      expect(line.parts!.lostCards).toBeCloseTo(-use.worth, 5);
      // The board after the run: both in the heap, the trashed program's memory free and the trojan's used (rules 3.9.3a)
      const { after } = runOutcome(s, g.server)!;
      const hosted = s.runner.rig.hardware.filter(h => h.hostedOnId === use.trash!.instanceId);
      for (const c of [use.trash!, ...hosted]) expect(after.runner.heap.some(h => h.instanceId === c.instanceId)).toBe(true);
      const memory = (c: { cardCode: string }) => getCardDefinition(c.cardCode).memory_cost ?? 0;
      expect(after.runner.memoryUnitsUsed).toBe(s.runner.memoryUnitsUsed - memory(use.trash!) + memory(use.program));
    });
  });

  it("is on the board a planned run leaves the rest of the turn: out of the hand, on its ice, the turn's use spent", () => {
    const before = boardsOf(147).find(b => b.turnNumber === 11 && b.activePlayer === 'runner' && !b.activeRun && !b.pendingPrompts.length && asked(b, 'runner', () => Object.keys(b.corp.servers).some(id => planned(b, id))))!;
    const server = Object.keys(before.corp.servers).find(id => asked(before, 'runner', () => planned(before, id)))!;
    const step = asked(before, 'runner', () => planned(before, server))!;
    const { after } = asked(before, 'runner', () => runOutcome(before, server))!;
    const code = step.program;
    expect(after.runner.grip.filter(c => c.cardCode === code).length).toBe(before.runner.grip.filter(c => c.cardCode === code).length - 1);
    expect(after.runner.rig.programs.find(c => c.cardCode === code && c.hostedOnId === step.ice)).toBeDefined();
    expect(after.runner.memoryUnitsUsed).toBe(before.runner.memoryUnitsUsed + (getCardDefinition(code).memory_cost ?? 0));
    expect(asked(after, 'runner', () => gripInstaller(after))).toBeUndefined();
  });

  it("counts LilyPAD's card for the turn's first program only", () => {
    const { s, ice, use } = met.find(m => m.b.runner.stack.length < m.s.runner.stack.length)!;
    const later = structuredClone({ ...s, turnFlags: { ...s.turnFlags, 'first:34023': 1 } });
    const without = asked(later, 'runner', () => gripUse(later, ice)!);
    expect(use.worth - without.worth).toBeCloseTo(asked(s, 'runner', () => effectDrawWorth(s, 1, s.runner.grip.length - 1, s.runner.clicks)), 5);
    expect(use.worth).toBeGreaterThan(without.worth);
  });

  it("is not offered again once used, in this run or the turn's next", () => {
    const { b, ice } = met[0];
    const next: GameState = { ...b, activeRun: null };
    for (const s of [b, next]) {
      expect(asked(s, 'runner', () => gripInstaller(s))).toBeUndefined();
      expect(asked(s, 'runner', () => gripUse(s, ice))).toBeUndefined();
    }
    const line = asked(next, 'runner', () => runLine(next, b.activeRun!.server, {}));
    expect(line.refused === undefined && line.line.some(x => x.kind === 'fetch' && x.card === null)).toBe(false);
  });

  it("is not read in the Corp's decision", () => {
    const { s, ice } = met[0];
    expect(asked(s, 'corp', () => gripUse(s, ice))).toBeUndefined();
  });
});
