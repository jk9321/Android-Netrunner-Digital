import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { runnerEffect } from '../src/ai/effectValues';
import { evaluate } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { iceWorth } from '../src/ai/iceValues';
import { gripLeft, keptUse, keptUses } from '../src/ai/keptInstall';
import { GameRunner } from '../src/ai/playout';
import { asSide } from '../src/ai/pricing';
import { walkRunAction } from '../src/ai/runner/inRun';
import { runLine } from '../src/ai/runner/runLine';
import { CardInstance, GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, hasKeyword } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';

/**
 * A search card kept on the table (keptInstall.ts): Self-modifying Code ("2 credits, [trash]: Search your stack for 1
 * program. Install it") and Simulchip ("As an additional cost, trash 1 installed program. [trash]: Install 1 program
 * from your heap, paying 3 less"). Three recorded Umbrella Supremacy games, each up to the start of a Runner turn.
 */
const games = JSON.parse(readFileSync('tests/fixtures/kept-install-games.json', 'utf8')) as { seed: number; corp: string; runner: string; moves: never[] }[];
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
const title = (s: GameState, id: string) => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : id; };
const SMC = '26090';
const SIMULCHIP = '26085';

/** The game's boards at the start of each Runner turn, the last one last, and the agent that saw them. */
function boards(seed: number) {
  const g = games.find(x => x.seed === seed)!;
  const runner = createAgent('runner', 'normal');
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  const starts: GameState[] = [];
  let turn = 0;
  const see = () => {
    if (s.activePlayer !== 'runner' || s.winner) return;
    (runner as unknown as { runnerContext(): { remember(s: GameState): void } }).runnerContext().remember(s);
    if (s.turnNumber !== turn && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s)) {
      turn = s.turnNumber;
      starts.push(s);
    }
  };
  see();
  for (const m of g.moves) {
    s = executeAction(s, m);
    see();
  }
  return { s, starts, runner };
}

/** The board just before a recorded run, by game (fixture kept-counters.json). */
function counterBoard(seed: number): GameState {
  const g = (JSON.parse(readFileSync('tests/fixtures/kept-counters.json', 'utf8')) as typeof games).find(x => x.seed === seed)!;
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.moves) s = executeAction(s, m);
  return s;
}

/** The rest of the turn: the points stolen and the programs fetched during a run. */
function playTurn(seed: number) {
  const { s, runner } = boards(seed);
  const g = new GameRunner({ ...s }, { corp: createAgent('corp', 'normal'), runner });
  while (!g.state.winner && g.state.turnNumber === s.turnNumber && g.state.activePlayer === 'runner') if (!g.step()) break;
  return { stolen: g.state.runner.score - s.runner.score, log: g.state.log.slice(s.log.length).map(l => l.message) };
}

const asked = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));
const rezzed = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.ice.filter(i => i.isRezzed));
/** The board with one more installed Runner card. */
function withCard(s: GameState, zone: 'programs' | 'hardware', card: Partial<CardInstance> & { cardCode: string }): GameState {
  const like = s.runner.stack[0] ?? s.runner.heap[0];
  const down = { ...like, instanceId: 'inst-99001', isRezzed: true, faceUp: true, tokens: {}, ...card } as CardInstance;
  return structuredClone({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, [zone]: [...s.runner.rig[zone], down] } } });
}
const without = (s: GameState, zone: 'programs' | 'hardware', code: string): GameState => ({ ...s, runner: { ...s.runner, rig: { ...s.runner.rig, [zone]: s.runner.rig[zone].filter(c => c.cardCode !== code) } } });

describe('a kept search card is the answer to one piece of ice', () => {
  it('runs on Self-modifying Code and fetches the trojan the ice needs: 3 points', () => {
    const { stolen, log } = playTurn(48280625);
    expect(stolen).toBe(3);
    const ran = log.findIndex(m => m.startsWith('Runner initiated a run'));
    expect(log.findIndex(m => m.startsWith('Runner used Self-modifying Code'))).toBeGreaterThan(ran);
  });

  it('runs on Simulchip: a trojan already used elsewhere is trashed for the one this ice needs, and Umbrella stays', () => {
    const { stolen, log } = playTurn(48280624);
    expect(stolen).toBe(3);
    expect(log.filter(m => m.startsWith('Runner initiated a run'))).toHaveLength(1);
    expect(log.some(m => m.includes('trashed Stowaway (Simulchip'))).toBe(true);
    expect(log.some(m => m.includes('trashed Umbrella'))).toBe(false);
  });

  it('opens one ice, not two', () => {
    const { s: s0 } = boards(48280624);
    const chip = getLegalActions(s0, 'runner').find(a => a.type === 'INSTALL_CARD' && title(s0, a.cardInstanceId) === 'Simulchip')!;
    const s = structuredClone(executeAction(s0, chip));
    const line = asked(s, () => runLine(s, 'remote-10', {}));
    expect(line.refused === undefined && line.line.map(x => x.kind)).toEqual(['fetch']);
    const two = structuredClone(s);
    const ice = two.corp.servers['remote-10'].ice;
    ice.push({ ...structuredClone(ice[0]), instanceId: 'inst-99002' });
    const stopped = asked(two, () => runLine(two, 'remote-10', {}));
    expect(stopped.refused === undefined && stopped.reaches).toBe(false);
  });

  it('breaks with the rig where the planned fetch is not offered', () => {
    const { s: s0, runner } = boards(48280625);
    const g = new GameRunner({ ...s0 }, { corp: createAgent('corp', 'normal'), runner });
    while (!(g.state.activeRun?.phase === 'encounter_ice' && !activePrompt(g.state)) && g.step());
    // Abaasy beside the kept card: the line still fetches, since Abaasy costs more. Not Mayfly: the program to fetch is picked at Mayfly's list price, while the walk charges the whole card, so the line breaks with it
    const s = withCard(g.state, 'programs', { cardCode: '33070' });
    const line = asked(s, () => runLine(s, s.activeRun!.server, {}));
    expect(line.refused === undefined && line.line.map(x => x.kind)).toEqual(['fetch']);
    const legal = getLegalActions(s, 'runner').filter(a => a.type !== 'USE_ABILITY');
    expect(asked(s, () => walkRunAction(s, legal, undefined))?.type).toBe('BOOST_BREAKER');
  });

  it('spends one card on one ice: the second stays when the first one\'s program breaks it', () => {
    const { s: s0, runner } = boards(48280624);
    const s = withCard(withCard(s0, 'hardware', { cardCode: SIMULCHIP }), 'hardware', { cardCode: SIMULCHIP, instanceId: 'inst-99002' });
    const go = getLegalActions(s, 'runner').find(a => a.type === 'INITIATE_RUN' && a.targetServerId === 'remote-10')!;
    const g = new GameRunner(executeAction(s, go), { corp: createAgent('corp', 'normal'), runner });
    while (!g.state.winner && g.state.activeRun && g.step());
    const log = g.state.log.slice(s.log.length).map(l => l.message);
    expect(log.some(m => m.startsWith('Run successful'))).toBe(true);
    expect(g.state.runner.rig.hardware.filter(c => c.cardCode === SIMULCHIP)).toHaveLength(1);
  });

  it('spends the counters of the break it makes: none are planned twice', () => {
    // Two ice, three Propeller counters each, four on it: Self-modifying Code's trojan is no way past both
    const s = counterBoard(50240874);
    const line = asked(s, () => runLine(s, 'remote-3', {}));
    expect(line.refused === undefined && line.reaches).toBe(false);
    // With enough for both it is
    const more = structuredClone(s);
    for (const c of more.runner.rig.programs) if (cardDef(c).title === 'Propeller') c.tokens.power = 8;
    const there = asked(more, () => runLine(more, 'remote-3', {}));
    expect(there.refused === undefined && there.reaches).toBe(true);
  });

  it('refills the spent program where the counters are gone by the second ice', () => {
    const s = counterBoard(50240832);
    const line = asked(s, () => runLine(s, 'remote-2', {}));
    expect(line.refused === undefined && line.reaches && line.line.map(x => x.kind)).toEqual(['break', 'fetch']);
    const chip = s.runner.rig.hardware.find(c => c.cardCode === SIMULCHIP)!;
    for (const ice of s.corp.servers['remote-2'].ice) {
      const uses = asked(s, () => keptUses(s, ice, chip));
      expect(uses).toHaveLength(2);
      expect(uses[1].price).toBeGreaterThanOrEqual(uses[0].price);
      expect(CARDS[uses[1].program.cardCode]?.installLoads).toBeDefined();
    }
  });

  it('loses what the trashed program hosts', () => {
    const s = structuredClone(counterBoard(50240832));
    const { programs, hardware } = s.runner.rig;
    // Every program that may be trashed hosts the breakers the way needs: none is left to break with
    const [host, propeller, revolver] = ['Muse', 'Propeller', 'Revolver'].map(t => programs.find(c => cardDef(c).title === t)!);
    for (const c of [propeller, revolver]) c.hostedOnId = host.instanceId;
    s.runner.rig.programs = [host, propeller, revolver];
    const chip = hardware.find(c => c.cardCode === SIMULCHIP)!;
    for (const ice of s.corp.servers['remote-2'].ice) {
      for (const use of asked(s, () => keptUses(s, ice, chip))) {
        const left = use.board.runner.rig.programs.map(c => c.instanceId);
        expect(use.trash?.instanceId === host.instanceId && left.some(id => id === propeller.instanceId || id === revolver.instanceId)).toBe(false);
        expect(left).toContain(use.program.instanceId);
      }
    }
    const lost = gripLeft(s, '', s.runner.grip[0], host).runner;
    expect(lost.rig.programs).toHaveLength(0);
    expect(lost.heap.filter(c => [host, propeller, revolver].some(p => p.instanceId === c.instanceId))).toHaveLength(3);
  });

  it('counts the credits: nothing it can pay for opens nothing', () => {
    const { s } = boards(48280625);
    const smc = withCard({ ...s, runner: { ...s.runner, credits: 1 } }, 'programs', { cardCode: SMC });
    const card = smc.runner.rig.programs.find(c => c.cardCode === SMC)!;
    expect(rezzed(smc).length).toBeGreaterThan(0);
    for (const ice of rezzed(smc)) expect(asked(smc, () => keptUse(smc, ice, card))).toBeUndefined();
  });

  it('is worth no more on the table than the best program it can reach, installed for free, and lowers one ice at most', () => {
    let seen = 0;
    for (const g of games) for (const s0 of boards(g.seed).starts) for (const [code, zone, from] of [[SMC, 'programs', 'stack'], [SIMULCHIP, 'hardware', 'heap']] as const) {
      // The trojans of the grip open ice of their own (handTrojan.test.ts), and take another one where the card takes theirs
      const s = structuredClone(without({ ...s0, runner: { ...s0.runner, grip: s0.runner.grip.filter(c => !hasKeyword(c, 'trojan')) } }, zone, code));
      const up = rezzed(s);
      if (!up.length) continue;
      seen++;
      asked(s, () => {
        const base = evaluate(s, 'runner');
        const kept = withCard(s, zone, { cardCode: code });
        const gain = evaluate(kept, 'runner') - base;
        // What the card is worth with nothing to fetch, its entry's own rate
        const flat = runnerEffect(s, code) ?? 0;
        const pool = [...s.runner[from], ...(from === 'heap' ? s.runner.rig.programs : [])].filter(c => cardDef(c).type_code === 'program');
        let best = 0;
        for (const q of new Map(pool.map(c => [c.cardCode, c])).values()) {
          const load = CARDS[q.cardCode]?.installLoads;
          const tokens: Record<string, number> = load ? { [load.counter]: load.n } : {};
          for (const host of hasKeyword(q, 'trojan') ? up : [undefined]) best = Math.max(best, evaluate(withCard(s, 'programs', { ...q, instanceId: 'inst-99001', tokens, hostedOnId: host?.instanceId }), 'runner') - base);
        }
        const at = `${g.seed} T${s.turnNumber} ${code}`;
        expect(gain, at).toBeLessThanOrEqual(best + flat + 0.01);
        expect(up.filter(i => iceWorth(s, i, 'runner') - iceWorth(kept, i, 'runner') > 0.5).length, at).toBeLessThanOrEqual(1);
      });
    }
    expect(seen).toBeGreaterThanOrEqual(30);
  });
});
