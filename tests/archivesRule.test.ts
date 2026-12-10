import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { archivesRuleAnswers } from '../src/ai/prompts';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { GameRunner } from '../src/ai/playout';

/**
 * Jeff's Archives rule ("never discard an agenda while a non-agenda is available"; archivesRuleAnswers in
 * src/ai/prompts.ts, a stopgap until tracker F239 prices an archived agenda as the Runner reads it). A card trashed from
 * HQ goes to Archives (rules 5.5.2a), where any later breach of Archives accesses it (7.4.1d) and the Runner must steal
 * an agenda it accesses (1.17.3d). Boards from the misplay scan's reference batch 48287212100 (beta ab0045ae, misplay-scan/
 * ref-batch-48287212100/read.md), at the start of the Corp turn of the alarm.
 */
const board = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/archives-rule/${name}.json`, 'utf8'));
const titles = (s: GameState, ids: string[]) => ids.map(id => cardDef(findCardAnywhere(s, id)!));
const pick = (s: GameState) => {
  const a = new HeuristicCorpAI().chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
  return a.choice.kind === 'effect_cards' ? titles(s, a.choice.cardInstanceIds) : [];
};

describe("Jeff's Archives rule on the Corp's picks of cards from HQ", () => {
  it('Hansei Review trashes Petty Cash or Regolith, not Sericulture Expansion, inside a line that scores this turn', () => {
    // Runner at 6: the score-now line (corp/core.ts Q3) scores the installed Sericulture with any of the three trashes
    const s = board('hansei-s2103-t17');
    const hansei = s.corp.hq.find(c => cardDef(c).title === 'Hansei Review')!;
    const s1 = executeAction(s, getLegalActions(s, 'corp').find(a => 'cardInstanceId' in a && a.cardInstanceId === hansei.instanceId)!);
    expect(activePrompt(s1)?.kind).toBe('effect_cards');
    const trashed = pick(s1);
    expect(trashed).toHaveLength(1);
    expect(trashed[0].type_code).not.toBe('agenda');
  });

  it("Plutus's rez cost with Spin Doctor rezzed: both agendas may go, and both are back out of Archives when the turn ends", () => {
    // Spin Doctor ("Remove this asset from the game: Shuffle up to 2 cards from Archives into R&D") takes them back in the
    // same window, so the rule stands aside (archivesReturn) and the chain's combo stands (Jeff 12-10)
    const s = board('plutus-s3133-t4');
    const plutus = Object.values(s.corp.servers).flatMap(v => v.root).find(c => cardDef(c).title === 'Plutus')!;
    let t = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: plutus.instanceId });
    const cost = activePrompt(t)!;
    t = executeAction(t, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: cost.id, choice: { kind: 'effect_choice', optionId: 'hq' } });
    expect(archivesRuleAnswers(t)).toBeUndefined();
    const g = new GameRunner(t, { corp: new HeuristicCorpAI(), runner: new HeuristicRunnerAI() });
    // the Runner's turn ends after the paid window (the rez came at its end), so play to the Corp's turn
    for (let i = 0; i < 200 && g.state.turnNumber === t.turnNumber && !g.state.winner; i++) g.step();
    expect(g.state.corp.hq.filter(c => cardDef(c).type_code === 'agenda')).toHaveLength(0);
    const archived = [...g.state.corp.archives.faceUp, ...g.state.corp.archives.faceDown];
    expect(archived.filter(c => cardDef(c).type_code === 'agenda')).toHaveLength(0);
  }, 120_000);

  it('the discard to hand size (5.6.3a) keeps the agendas while Seamless Launch or Event Horizon can go (Thule, round 2 corp-1 step 1 pair 24)', () => {
    // 7 cards, 4 of them agendas: discarding 2 leaves 2 non-agendas to send first. Discarded cards go to Archives (5.5.2a)
    const s = board('discard-thule-corp1-p24');
    const p = activePrompt(s);
    expect(p?.kind).toBe('discard');
    const a = new HeuristicCorpAI().chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
    const ids = a.choice.kind === 'discard' ? a.choice.cardInstanceIds : [];
    expect(ids).toHaveLength(2);
    expect(titles(s, ids).filter(c => c.type_code === 'agenda')).toHaveLength(0);
  });

  it('stands aside where a card can take an agenda back out of Archives before the Runner turn (Spin Doctor rezzed, Project Ingatan with a counter)', () => {
    // Jeff 12-10: decks that get an agenda back out of Archives may discard one on purpose; the chain sees the return
    const s = board('discard-thule-corp1-p24');
    expect(archivesRuleAnswers(s)).toBeDefined();
    const spin = structuredClone(s);
    const doctor = createCardInstance(spin, '30053');
    doctor.isRezzed = true;
    spin.corp.servers.hq.root.push(doctor);
    expect(archivesRuleAnswers(spin)).toBeUndefined();
    const ingatan = structuredClone(s);
    const scored = createCardInstance(ingatan, '35038');
    ingatan.corp.scoreArea.push(scored);
    expect(archivesRuleAnswers(ingatan)).toBeDefined();
    scored.tokens = { ...scored.tokens, agenda: 1 };
    expect(archivesRuleAnswers(ingatan)).toBeUndefined();
  });
});
