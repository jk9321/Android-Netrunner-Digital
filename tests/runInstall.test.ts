import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, hasKeyword } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';

/**
 * Installing a program at the ice encountered (runner/runInstall.ts): Umbrella Supremacy's Arissana ("Once per turn: install
 * 1 program from your grip ... only during a run ... trash that program if it is not a trojan"), Self-modifying Code and
 * Simulchip. Seven recorded games, each up to an encounter where one of them can be used, with the turn played on from there.
 */
const games = JSON.parse(readFileSync('tests/fixtures/run-install-games.json', 'utf8')) as { seed: number; corp: string; runner: string; moves: never[] }[];
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
const title = (s: GameState, id: string) => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : id; };

function at(seed: number) {
  const g = games.find(x => x.seed === seed)!;
  const runner = createAgent('runner', 'normal');
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.moves) {
    if (s.activePlayer === 'runner' && !s.winner) (runner as unknown as { runnerContext(): { remember(s: GameState): void } }).runnerContext().remember(s);
    s = executeAction(s, m);
  }
  return { s, runner };
}

/** The board with the grip's trojans under the stack: a fetched one is the only way past the ice. */
function noTrojan(seed: number) {
  const { s: real, runner } = at(seed);
  const s = structuredClone(real);
  const trojans = s.runner.grip.filter(c => hasKeyword(c, 'trojan'));
  s.runner.grip = s.runner.grip.filter(c => !trojans.includes(c));
  s.runner.stack.push(...trojans);
  return { s, runner };
}

/** The rest of the turn: the points stolen and the log. */
function playTurn(seed: number) {
  const { s, runner } = at(seed);
  const g = new GameRunner({ ...s }, { corp: createAgent('corp', 'normal'), runner });
  while (!g.state.winner && g.state.turnNumber === s.turnNumber && g.state.activePlayer === 'runner') if (!g.step()) break;
  const log = g.state.log.slice(s.log.length).map(l => l.message);
  return { stolen: g.state.runner.score - s.runner.score, log };
}

describe('the Runner installs a program at the ice it encounters', () => {
  it('Arissana puts Chromatophores on the ice in front, a facedown ice still ahead, and the run gets in', () => {
    for (const seed of [48280840, 48280851]) {
      const { s, runner } = at(seed);
      const a = runner.chooseAction({ ...s });
      expect(a.type === 'USE_ABILITY' && a.cardInstanceId, String(seed)).toBe(s.runner.identity.instanceId);
      expect(playTurn(seed).stolen, String(seed)).toBe(3);
    }
  });

  it('keeps her where the ice in front is already answered', () => {
    const { s, runner } = at(48281968);
    expect(title(s, s.activeRun!.encounter!.iceId)).toBe('M.I.C.');
    const a = runner.chooseAction({ ...s });
    expect(a.type === 'USE_ABILITY' && a.cardInstanceId === s.runner.identity.instanceId).toBe(false);
  });

  it('gives the answers it was priced with: Self-modifying Code fetches Chromatophores, not Muse', () => {
    const { s, runner } = noTrojan(48281301);
    const start = runner.chooseAction({ ...s });
    expect(start.type === 'USE_ABILITY' && title(s, start.cardInstanceId)).toBe('Self-modifying Code');
    let x = executeAction(s, start);
    const picked: string[] = [];
    while (activePrompt(x)?.side === 'runner') {
      const a = runner.chooseAction(x);
      if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards') picked.push(...a.choice.cardInstanceIds.map(id => title(x, id)));
      if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice') picked.push(title(x, a.choice.optionId));
      x = executeAction(x, a);
    }
    expect(picked).toEqual(['Chromatophores', 'Tocsin']);
  });

  it('fetches Umbrella where the hand holds the trojan for the ice, and steals', () => {
    const { stolen, log } = playTurn(48281301);
    expect(stolen).toBe(3);
    const at = ['to install Umbrella (Self-modifying Code)', 'to install Stowaway on a piece of ice (Arissana', 'on Tocsin with Umbrella'].map(t => log.findIndex(m => m.includes(t)));
    expect(at[0]).toBeGreaterThanOrEqual(0);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('gives the same answer when a prompt is asked again (the table changed while it was choosing)', () => {
    const { s, runner } = noTrojan(48281301);
    let x = executeAction(s, runner.chooseAction({ ...s }));
    let asked = 0;
    for (; activePrompt(x)?.side === 'runner'; asked++) {
      const first = runner.chooseAction({ ...x });
      expect(runner.chooseAction({ ...x })).toEqual(first);
      x = executeAction(x, first);
    }
    expect(asked).toBe(2);
    const program = x.runner.rig.programs.find(p => p.hostedOnId === s.activeRun!.encounter!.iceId);
    expect(program && cardDef(program).title).toBe('Chromatophores');
  });

  it('trashes the installed copy it priced, not one of the same name on an ice still to pass', () => {
    const { s: real, runner } = at(48281068);
    const s = structuredClone(real);
    const ice = s.corp.servers[s.activeRun!.server].ice.map(c => c.instanceId);
    const elsewhere = Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.isRezzed && !ice.includes(c.instanceId) && !s.runner.rig.programs.some(p => p.hostedOnId === c.instanceId))!;
    // Coalescence becomes a second Pichação, on an ice of another server, listed after the one on this run; without the two
    // Propellers, one of them spare, it is the cheapest to lose
    const kept = s.runner.rig.programs.find(p => cardDef(p).title === 'Pichação')!;
    const rest = s.runner.rig.programs.filter(p => p !== kept && !['Coalescence', 'Propeller'].includes(cardDef(p).title));
    const spare = { ...structuredClone(kept), instanceId: s.runner.rig.programs.find(p => cardDef(p).title === 'Coalescence')!.instanceId, hostedOnId: elsewhere.instanceId };
    s.runner.rig.programs = [kept, spare, ...rest];
    const start = runner.chooseAction({ ...s });
    expect(start.type === 'USE_ABILITY' && title(s, start.cardInstanceId)).toBe('Simulchip');
    const x = executeAction(s, start);
    const cost = runner.chooseAction(x);
    expect(cost.type === 'RESOLVE_PROMPT' && cost.choice.kind === 'effect_cards' && cost.choice.cardInstanceIds).toEqual([spare.instanceId]);
  });

  it('starts none that leaves the run worth nothing', () => {
    // A trojan from Arissana would win more back than a click's worth, and the run would still be worth less than nothing
    const { s, runner } = at(48301126);
    expect(s.activeRun!.encounter).toBeTruthy();
    expect(runner.chooseAction({ ...s }).type).toBe('CONTINUE_RUN');
  });

  // Arissana's Slap Vandal stops Vampyronassa, and the credits it took are then short for the facedown ice behind (Tatu-Bola):
  // the run is turned back where the Runner without it got in. It waits for runInstall.ts to price the ice still ahead
  it.fails('keeps the credits for the ice still ahead, and steals', () => {
    expect(playTurn(48281740).stolen).toBe(3);
  });

  it('never trashes a trojan on an ice still to pass to pay for one', () => {
    const { s } = at(48281068);
    const run = s.activeRun!;
    const ice = s.corp.servers[run.server].ice.map(c => c.instanceId);
    const onRun = s.runner.rig.programs.filter(p => p.hostedOnId && ice.includes(p.hostedOnId)).map(p => cardDef(p).title);
    expect(onRun).toContain('Pichação');
    const { stolen, log } = playTurn(48281068);
    // The Runner's own trashes: with the steal made and 5 points it goes on to HQ, where the Corp's Bumi 1.0 trashes it on its rez
    expect(log.filter(l => /Runner trashed Pichação/.test(l))).toEqual([]);
    expect(stolen).toBe(2);
  });
});

describe('the Corp learns nothing of the real grip from it', () => {
  it("makes the same move whatever the Runner holds: the grip and the top of the stack trade places", () => {
    let asked = 0;
    for (const g of games) {
      let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
      let last: GameState | undefined;
      for (const m of g.moves as { player: string }[]) {
        if (m.player === 'corp' && s.activeRun && !activePrompt(s)) last = s;
        s = executeAction(s, m as never);
      }
      if (!last) continue;
      asked++;
      const n = Math.min(last.runner.grip.length, last.runner.stack.length);
      const swapped: GameState = { ...last, runner: { ...last.runner, grip: [...last.runner.stack.slice(0, n), ...last.runner.grip.slice(n)], stack: [...last.runner.grip.slice(0, n), ...last.runner.stack.slice(n)] } };
      expect(createAgent('corp', 'normal').chooseAction(swapped), String(g.seed)).toEqual(createAgent('corp', 'normal').chooseAction({ ...last }));
    }
    expect(asked).toBeGreaterThan(3);
  });

  it('makes room with the spent breaker, not with Umbrella, which breaks through the trojans it needs (report-143 turn 9)', () => {
    const report = JSON.parse(readFileSync('tests/fixtures/human-games/report-143.json', 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const runner = createAgent('runner', 'normal');
    for (const m of (report.moves as GameAction[]).slice(0, 145)) {
      if (s.activePlayer === 'runner') (runner as unknown as { runnerContext(): { remember(s: GameState): void } }).runnerContext().remember(s);
      s = executeAction(s, m);
    }
    const inRig = (z: GameState) => z.runner.rig.programs.map(c => cardDef(c).title);
    expect(inRig(s).sort()).toEqual(['Muse', 'Propeller', 'Stowaway', 'Umbrella']);
    // Set up as a person would: a Chromatophores on the inner ice first, Stowaway's memory for it, then the run
    const remote = s.corp.servers['remote-1'];
    const grip = s.runner.grip.find(c => cardDef(c).title === 'Chromatophores')!;
    const stowaway = s.runner.rig.programs.find(c => cardDef(c).title === 'Stowaway')!;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: grip.instanceId, hostInstanceId: remote.ice[0].instanceId, trashFirst: [stowaway.instanceId] } as GameAction);
    s = executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' } as GameAction);
    const before = s;
    const g = new GameRunner({ ...s }, { corp: createAgent('corp', 'normal'), runner });
    while (g.state.activeRun && !g.state.winner) if (!g.step()) break;
    expect(inRig(g.state)).toContain('Umbrella');
    expect(inRig(g.state)).not.toContain('Propeller');
    expect(g.state.runner.score - before.runner.score).toBe(3);
  });
});
